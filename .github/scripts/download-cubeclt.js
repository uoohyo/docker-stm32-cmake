#!/usr/bin/env node
/**
 * Download STM32CubeCLT-Lnx installer using Puppeteer.
 *
 * Why Puppeteer: ST's download proxy requires an authenticated session established
 * via CAS SSO and the official product page's asynchronous download flow.
 *
 * Flow:
 *   1. Fetch sw-versions-nli.html for the requested version's CAS login URL
 *      and public installer path, when ST exposes one.
 *   2. Sign in on the official myST CAS page using HTTP/1.1.
 *   3. Follow the advertised version-bound CAS link and its official continuation.
 *   4. Validate ST's resolved Linux installer target and capture the file via CDP.
 *      The self-hosted runner requires a desktop display for the browser.
 *
 * Required env vars: CUBECLT_VERSION, ST_USERNAME, ST_PASSWORD
 * Optional env var:  OUTPUT_DIR (default: current directory)
 *
 * Stdout: absolute path of the downloaded file (for use in shell scripts)
 * Stderr: progress / diagnostic messages
 */

const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');
const { validateCredentialInput, parseVersionInfo, validateLoginUrl, authenticationRedirectError, validateRuntimeCasUrl, validateCredentialForm, isTrustedNavigationUrl, credentialGuardDiagnostic, navigationOriginDiagnostic, pageRouteDiagnostic } = require('./st-download-links');

const { stopped, matchesDownloadTarget, expectedFilename, navigationResponseDiagnostic, readFlowSignals, assertFlowState, waitForOfficialDownload } = require('./st-download-flow');

const VERSION    = process.env.CUBECLT_VERSION;
const USERNAME   = process.env.ST_USERNAME;
const PASSWORD   = process.env.ST_PASSWORD;
const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || '.');
const MAX_RETRIES = 3;

const ST_VERSIONS_URL = 'https://www.st.com/content/st_com/en/products/development-tools/software-development-tools/stm32-software-development-tools/stm32-ides/stm32cubeclt.sw-versions-nli.html';

function launchBrowser() {
  return puppeteer.launch({
    headless: false,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--disable-http2',
    ],
  });
}

// ---------------------------------------------------------------------------
// Step 1: fetch download path and CAS login URL for the requested version
// ---------------------------------------------------------------------------
async function getVersionInfo(version) {
  console.error('Fetching version list from ST...');
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setExtraHTTPHeaders({ 'Referer': 'https://www.st.com/en/development-tools/stm32cubeclt.html' });

    const res = await page.goto(ST_VERSIONS_URL, { waitUntil: 'networkidle2', timeout: 120000 });
    if (!res || res.status() >= 400) throw new Error(`ST version page unavailable: HTTP ${res ? res.status() : 'no-response'}`);
    const html = await res.text();

    return parseVersionInfo(html, version);
  } finally {
    await browser.close();
  }
}

// ---------------------------------------------------------------------------
// Step 2 + 3: authenticate via CAS, then download the file
// ---------------------------------------------------------------------------
async function downloadWithAuth({ casLoginUrl, downloadUrl }) {
  if (!validateLoginUrl(casLoginUrl, VERSION)) throw new Error('Invalid version-bound ST authentication entry point');
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    let trustedNavigation = true;
    let flowFailure = null;
    let loginRequestStarted = false;
    let installerFilename = downloadUrl ? expectedFilename(downloadUrl) : null;
    const rejectedNavigation = [];
    const inspectNavigation = (value, source) => {
      if (isTrustedNavigationUrl(value)) return;
      trustedNavigation = false;
      if (rejectedNavigation.length < 8) rejectedNavigation.push({ source, ...navigationOriginDiagnostic(value) });
    };
    page.on('framenavigated', frame => {
      if (frame !== page.mainFrame() || frame.url() === 'about:blank') return;
      inspectNavigation(frame.url(), 'committed');
    });
    page.on('response', response => {
      const request = response.request();
      if (!request.isNavigationRequest() || request.frame() !== page.mainFrame()) {
        const route = pageRouteDiagnostic(request.url());
        if (request.method() === 'POST' && route.origin === 'https://my.st.com' && route.routeClass === 'cas-login') {
          const diagnostic = navigationResponseDiagnostic(response);
          console.error(`  ST asynchronous login response: ${JSON.stringify(diagnostic)}`);
          if ([401, 403].includes(diagnostic.status)) flowFailure = stopped(`ST login returned HTTP ${diagnostic.status}; authentication is not verified`);
        }
        return;
      }
      for (const item of [...request.redirectChain(), request]) inspectNavigation(item.url(), 'http-chain');
      const diagnostic = navigationResponseDiagnostic(response);
      console.error(`  ST main-frame response: ${JSON.stringify(diagnostic)}`);
      if ([401, 403].includes(diagnostic.status)) flowFailure = stopped(`ST navigation returned HTTP ${diagnostic.status}; authentication is not verified`);
    });
    // Refuse a wrong-version endpoint before any file request leaves the browser.
    // Allow ST's own frontend to construct session parameters; never inspect or
    // copy their values into Node, logs, or a manually assembled request.
    await page.setRequestInterception(true);
    page.on('request', request => {
      const route = pageRouteDiagnostic(request.url());
      if (request.method() === 'POST' && route.origin === 'https://my.st.com' && route.routeClass === 'cas-login') {
        loginRequestStarted = true;
        console.error(`  ST login request started: navigation=${request.isNavigationRequest()}`);
      }
      if (request.isNavigationRequest() && route.routeClass === 'download-endpoint') {
        if (!matchesDownloadTarget(request.url(), downloadUrl, VERSION) ||
            (installerFilename && expectedFilename(request.url()) !== installerFilename)) {
          flowFailure = stopped('ST attempted a different installer target; request blocked');
          void request.abort().catch(() => {});
          return;
        }
        installerFilename = expectedFilename(request.url());
      }
      void request.continue().catch(() => {});
    });
    // Register download handlers BEFORE opening a download URL, since ST
    // may send the file immediately or redirect through its login service.
    if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });

    const client = await page.createCDPSession();
    await client.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: OUTPUT_DIR,
      eventsEnabled: true,
    });

    let suggestedFilename = null;
    let downloadFailed = false;
    client.on('Browser.downloadWillBegin', (event) => {
      if (event.suggestedFilename !== installerFilename) {
        flowFailure = stopped('ST download filename does not match the requested installer; download canceled');
        void client.send('Browser.cancelDownload', { guid: event.guid }).catch(() => {});
        return;
      }
      suggestedFilename = installerFilename;
      console.error('  Browser download started');
    });
    client.on('Browser.downloadProgress', (event) => {
      if (event.state === 'canceled') downloadFailed = true;
    });

    // Credentials are entered only on a validated official CAS route.
    const isCasPage = () => trustedNavigation && Boolean(validateRuntimeCasUrl(page.url(), casLoginUrl, VERSION));
    const requireTrustedCredentialPage = async () => {
      const forms = await page.evaluate(() => {
        const username = document.querySelector('input[name="username"]');
        const password = document.querySelector('input[name="password"]');
        const first = username?.closest('form');
        const second = password?.closest('form');
        const loginSubmit = document.querySelector('#loginSubmit');
        const submitters = first ? [...first.elements].filter(control => !control.disabled &&
          ((control.tagName === 'BUTTON' && control.type === 'submit') ||
           (control.tagName === 'INPUT' && ['submit', 'image'].includes(control.type)))) : [];
        return {
          action: first?.action || '', method: first?.method || '',
          sameForm: Boolean(first && first === second && loginSubmit?.form === first),
          usernamePresent: Boolean(username), passwordPresent: Boolean(password),
          submitters: submitters.map(control => ({
            action: control.hasAttribute('formaction') ? control.formAction : first.action,
            method: control.hasAttribute('formmethod') ? control.formMethod : first.method,
          })),
        };
      }).catch(() => ({ action: '', sameForm: false }));
      if (!isCasPage() || !validateCredentialForm(forms, page.url(), casLoginUrl, VERSION)) {
        const error = authenticationRedirectError(page.url(), forms.action, VERSION);
        error.message += `; credentialGuard=${JSON.stringify(credentialGuardDiagnostic(forms, page.url(), casLoginUrl, VERSION, trustedNavigation))}; rejectedNavigation=${JSON.stringify(rejectedNavigation)}`;
        throw error;
      }
    };

    // Establish the myST session before following the advertised product SSO link.
    console.error('Opening the official myST login page...');
    const authResponse = await page.goto('https://my.st.com/cas/login', {
      waitUntil: 'networkidle2',
      timeout: 90000,
    }).catch(error => {
      // Chromium aborts navigation when the response is a file download.
      console.error(`  Initial navigation interrupted (${error.name}); waiting for download/form signals`);
    });

    if (authResponse) {
      console.error(`  Authentication response: ${JSON.stringify(navigationResponseDiagnostic(authResponse))}`);
    }

    if (flowFailure) throw flowFailure;

    if (isCasPage()) {
      console.error('  Waiting for ST CAS username input...');
      await page.waitForSelector('input[name="username"]', { timeout: 30000 });
      // A redirect while waiting for the form must not bypass origin validation.
      await requireTrustedCredentialPage();
      console.error('  Entering ST credentials on validated CAS page...');
      await page.type('input[name="username"]', USERNAME, { delay: 50 });
      await requireTrustedCredentialPage();
      await page.type('input[name="password"]', PASSWORD, { delay: 50 });
      await requireTrustedCredentialPage();
      const [submissionResponse] = await Promise.all([
        page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 90000 }).catch(() => {
          throw stopped(`ST login submission did not complete navigation; requestStarted=${loginRequestStarted}; authentication is not verified, no automatic retry`);
        }),
        page.click('#loginSubmit'),
      ]);
      console.error(`  Login submission navigation: ${JSON.stringify(submissionResponse ? navigationResponseDiagnostic(submissionResponse) : { status: null })}`);
      console.error('  Login form submitted; navigation completed (authentication not yet verified)');
    }

    assertFlowState(page, { failure: flowFailure, trustedNavigation }, VERSION);
    const signals = await page.evaluate(readFlowSignals);
    if (signals.consent || signals.challenge || signals.accountAction) {
      throw stopped('ST requires consent, verification, or account interaction; no automatic acceptance or retry');
    }
    if (signals.usernameInput || signals.passwordInput) {
      throw stopped('ST returned a login form after submission; authentication is not verified');
    }
    console.error('Following the official version-bound ST return link...');
    await page.goto(casLoginUrl, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(error => {
      console.error(`  Version return navigation interrupted (${error.name}); waiting for download/form signals`);
    });

    console.error('Waiting for the official version-bound ST download flow (up to 120s)...');
    const currentFlowState = () => ({
      filename: suggestedFilename,
      failure: flowFailure || (downloadFailed ? stopped('Download was canceled by the browser') : null),
      trustedNavigation,
    });
    suggestedFilename = await waitForOfficialDownload(page, currentFlowState, { version: VERSION });

    // Once the browser has started downloading, allow enough time for the
    // large STM32CubeCLT ZIP to be transferred and verified.
    const deadline = Date.now() + 20 * 60 * 1000;

    const outFile = path.join(OUTPUT_DIR, suggestedFilename);
    let prevSize = -1, stable = 0;
    const STABLE_CHECKS = 5;        // 5 checks × 5s = 25s (balanced: safer than 15s, faster than 40s)
    const CHECK_INTERVAL = 5000;    // 5 seconds between checks
    while (stable < STABLE_CHECKS && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, CHECK_INTERVAL));
      assertFlowState(page, currentFlowState(), VERSION);
      const sz = fs.existsSync(outFile) ? fs.statSync(outFile).size : 0;
      if (sz > 0 && sz === prevSize) { stable++; } else { stable = 0; prevSize = sz; }
      if (sz > 0) console.error(`  ${Math.round(sz / 1024 / 1024)} MB downloaded...`);
    }

    assertFlowState(page, currentFlowState(), VERSION);
    const finalSize = fs.existsSync(outFile) ? fs.statSync(outFile).size : 0;
    if (finalSize < 1024 * 1024) throw new Error(`File too small (${finalSize} bytes) — likely an error page`);

    // Verify ZIP integrity to catch corrupted/incomplete downloads
    console.error('Verifying ZIP integrity...');
    const { execFileSync } = require('child_process');
    try {
      execFileSync('unzip', ['-t', outFile], { stdio: 'pipe' });
      console.error('✓ ZIP integrity check passed');
    } catch (err) {
      throw new Error(`Corrupted ZIP file: ${err.message}`);
    }

    assertFlowState(page, currentFlowState(), VERSION);
    console.error(`Download complete (${Math.round(finalSize / 1024 / 1024)} MB)`);
    console.log(outFile); // stdout: path for calling scripts
    return outFile;
  } finally {
    await browser.close();
  }
}

// ---------------------------------------------------------------------------
// Main: retry loop
// ---------------------------------------------------------------------------
async function main() {
  if (!VERSION || !USERNAME || !PASSWORD) {
    console.error('Required env vars: CUBECLT_VERSION, ST_USERNAME, ST_PASSWORD');
    process.exit(1);
  }
  if (!validateCredentialInput(USERNAME, PASSWORD)) {
    throw stopped('ST_USERNAME must be the myST email address without whitespace and ST_PASSWORD must be nonempty');
  }
  console.error(`Downloading STM32CubeCLT-Lnx ${VERSION} to ${OUTPUT_DIR}`);

  let lastError;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      console.error(`\n[Attempt ${attempt}/${MAX_RETRIES}]`);
      const info = await getVersionInfo(VERSION);
      console.error(`Download endpoint: ${JSON.stringify(info.downloadUrl ? pageRouteDiagnostic(info.downloadUrl) : { routeClass: 'encrypted-metadata' })}`);
      const outFile = await downloadWithAuth(info);

      // Final verification in retry loop (redundant with downloadWithAuth, but ensures robustness)
      const { execFileSync } = require('child_process');
      execFileSync('unzip', ['-t', outFile], { stdio: 'pipe' });
      console.error('✓ Download and verification successful');
      return;
    } catch (e) {
      lastError = e;
      console.error(`[Attempt ${attempt}] Failed: ${e.message}`);
      if (e.nonRetryable) break;
      if (attempt < MAX_RETRIES) {
        const delay = attempt * 15000;
        console.error(`Retrying in ${delay / 1000}s...`);
        await new Promise(r => setTimeout(r, delay));
      }
    }
  }
  throw lastError;
}

main().catch(e => {
  console.error('Fatal error:', e.message);
  process.exit(1);
});
