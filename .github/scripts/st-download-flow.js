'use strict';

const { pageRouteDiagnostic, responseDiagnostic } = require('./st-download-links');

function stopped(message) {
  const error = new Error(message);
  error.nonRetryable = true;
  return error;
}

// The metadata path identifies the installer. ST's own frontend, not this
// downloader, supplies its session-dependent request parameters.
function matchesDownloadTarget(value, expected, version) {
  try {
    const actual = new URL(value);
    if (actual.origin !== 'https://www.st.com' || actual.username || actual.password ||
        actual.pathname !== '/bin/st/s3-software-download' ||
        actual.searchParams.getAll('s3url').length !== 1) return false;
    const resource = actual.searchParams.get('s3url');
    if (expected && resource !== new URL(expected).searchParams.get('s3url')) return false;
    if (!/^\d+\.\d+\.\d+$/.test(version || '')) return false;
    const escaped = version.replaceAll('.', '\\.');
    const productVersion = version.replaceAll('.', '-');
    return new RegExp(`^publish/STM32CubeCLT-Lnx(?:-v${productVersion})?/${escaped}/en/(?:st-)?stm32cubeclt_${escaped}[_-][A-Za-z0-9_.-]+\\.sh\\.zip$`).test(resource);
  } catch { return false; }
}

function expectedFilename(downloadUrl) {
  const target = new URL(downloadUrl).searchParams.get('s3url');
  const name = target?.split('/').at(-1);
  if (!name || !/^[A-Za-z0-9_.-]+\.sh\.zip$/.test(name)) throw stopped('Invalid installer filename in ST metadata');
  return name;
}

// Only fixed method labels, a status, a canonical route and an origin escape.
// response.url(), rather than page.url(), identifies an HTTP error even when
// Chromium subsequently commits chrome-error://chromewebdata/.
function navigationResponseDiagnostic(response) {
  const method = response.request().method();
  return { method: ['GET', 'POST', 'HEAD'].includes(method) ? method : 'other',
    ...responseDiagnostic(response.status(), response.headers(), response.url()) };
}

function wrongProductReturn(location, version) {
  try {
    const url = new URL(location);
    if (url.origin !== 'https://www.st.com' || !url.pathname.startsWith('/en/development-tools/stm32cubeclt.')) return false;
    if (!url.pathname.includes('.product=') && !url.pathname.includes('.version=')) return false;
    return !url.pathname.endsWith(`.product=STM32CubeCLT-Lnx.version=${version}.html`);
  } catch { return false; }
}

function readDownloadEvent() {
  // ST retains the announced transfer after its temporary iframe disappears.
  const event = window.STFED?.getSoftware?._state?.dlEvents?.start;
  if (typeof event?.downloadPath !== 'string' || !event.downloadPath || typeof event.version !== 'string') return null;
  try { return { url: new URL(event.downloadPath, location.href).href, version: event.version }; }
  catch { return null; }
}

// Runs in the page and returns booleans only. Visible controls/dialogs, not
// footer mentions of licenses or CAPTCHA, indicate an outstanding interaction.
function readFlowSignals() {
  const visible = selector => [...document.querySelectorAll(selector)].some(element => {
    const style = getComputedStyle(element);
    return style.visibility !== 'hidden' && style.display !== 'none' && element.getClientRects().length > 0;
  });
  return {
    usernameInput: visible('input[name="username"]'),
    passwordInput: visible('input[type="password"]'),
    consent: visible('#licenseModal, #licenseModalNew, .accept-license, #userLMUTCAccept'),
    challenge: visible('input[autocomplete="one-time-code"], input[name="otp"], input[name="captcha"], iframe[src*="/recaptcha/api2/bframe"], iframe[src*="/hcaptcha.com/captcha/"]'),
    accountAction: visible('#validationModal, #loginOrCreateAccountModal, #secondDownloadUpdateModal, #downloadFailModal, #cookieAlertModal'),
    frontendReady: window.endLoadingSoftware === true,
  };
}

function assertFlowState(page, current, version) {
  if (current.failure) throw current.failure;
  if (!current.trustedNavigation) throw stopped('ST navigation left the trusted flow; authentication is not verified');
  if (wrongProductReturn(page.url(), version)) throw stopped('ST returned a different product or version; download refused');
}

async function waitForOfficialDownload(page, state, { version, timeout = 120000, interval = 500, log = console.error } = {}) {
  const deadline = Date.now() + timeout;
  let lastSignals = {};
  while (Date.now() < deadline) {
    const current = state();
    assertFlowState(page, current, version);
    // Execution contexts may disappear during an SSO hop. Never force a new
    // navigation just because the previous DOMContentLoaded has fired.
    const signals = await page.evaluate(readFlowSignals).catch(() => null);
    if (signals) {
      lastSignals = signals;
      if (signals.consent || signals.challenge || signals.accountAction) {
        log(`  ST interaction required: ${JSON.stringify({ ...pageRouteDiagnostic(page.url()), signals })}`);
        throw stopped('ST requires consent, verification, or account interaction; no automatic acceptance or retry');
      }
      if (signals.usernameInput && signals.passwordInput) throw stopped('ST returned a login form after submission; authentication is not verified');
    }
    if (state().filename) {
      assertFlowState(page, state(), version);
      return state().filename;
    }
    await new Promise(resolve => setTimeout(resolve, interval));
  }
  log(`  ST continuation timed out: ${JSON.stringify({ ...pageRouteDiagnostic(page.url()), signals: lastSignals })}`);
  throw stopped('Official ST download did not start within the frontend initialization window; no bare URL fallback or automatic login retry');
}

module.exports = { readDownloadEvent, stopped, matchesDownloadTarget, expectedFilename, navigationResponseDiagnostic, wrongProductReturn, readFlowSignals, assertFlowState, waitForOfficialDownload };
