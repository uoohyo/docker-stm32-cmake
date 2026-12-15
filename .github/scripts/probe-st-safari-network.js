#!/usr/bin/env node
'use strict';

const { spawn } = require('node:child_process');
const readline = require('node:readline');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { parseVersionInfo, validateCredentialInput, validateCredentialForm,
  isTrustedNavigationUrl, pageRouteDiagnostic } = require('./st-download-links');
const { readFlowSignals, wrongProductReturn, matchesDownloadTarget, expectedFilename } = require('./st-download-flow');

const version = process.env.CUBECLT_VERSION;
const username = process.env.ST_USERNAME;
const password = process.env.ST_PASSWORD;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  assert.match(version || '', /^\d+\.\d+\.\d+$/);
  if (username || password) assert.ok(validateCredentialInput(username, password), 'Invalid ST credential inputs');
  const downloadDirectory = path.join(os.homedir(), 'Downloads');
  const existingFiles = new Set(fs.readdirSync(downloadDirectory));
  const driver = spawn('/usr/bin/safaridriver', ['--mcp'], { stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map();
  let nextId = 0;
  let submitted = false;
  const lines = readline.createInterface({ input: driver.stdout });
  lines.on('line', line => {
    try {
      const response = JSON.parse(line);
      const waiter = pending.get(response.id);
      if (!waiter) return;
      clearTimeout(waiter.timer);
      pending.delete(response.id);
      waiter.resolve(response);
    } catch {}
  });
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('Safari diagnostic request timed out')); }, 90000);
    pending.set(id, { resolve, timer });
    driver.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const tool = async (name, args = {}) => {
    const response = await request('tools/call', { name, arguments: args });
    if (response.error || response.result?.isError) throw new Error(`Safari ${name} failed`);
    return response.result;
  };
  const decode = result => JSON.parse(result.content.find(part => part.type === 'text').text);
  const evaluate = async expression => decode(await tool('evaluate_javascript', { expression }));
  const snapshot = () => evaluate(`return {url:location.href, ready:document.readyState, signals:(${readFlowSignals})()};`);
  const reportNetwork = async () => {
    const report = decode(await tool('list_network_requests', { filter: { url_substring: 'st.com' } }));
    const requests = report.requests.filter(item => isTrustedNavigationUrl(item.url));
    console.error(JSON.stringify({ navigation: requests.filter(item =>
      pageRouteDiagnostic(item.url).routeClass === 'cas-login' || new URL(item.url).hostname === 'sso.st.com')
      .map(item => ({ ...pageRouteDiagnostic(item.url),
        method: ['GET', 'POST'].includes(item.method) ? item.method : 'other', status: item.status })) }));
    return requests;
  };
  try {
    await request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'st-login-diagnostic', version: '1' } });
    driver.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    await tool('navigate_to_url', { url: 'https://www.st.com/content/st_com/en/products/development-tools/software-development-tools/stm32-software-development-tools/stm32-ides/stm32cubeclt.sw-versions-nli.html' });
    const info = parseVersionInfo(await evaluate('return document.documentElement.outerHTML;'), version);
    await tool('list_network_requests', { clear: true });
    await tool('navigate_to_url', { url: info.casLoginUrl });
    const deadline = Date.now() + 45000;
    while (true) {
      const state = await snapshot();
      if (state.ready === 'complete' && state.signals.usernameInput) break;
      assert.ok(Date.now() < deadline, 'Safari product SSO did not finish loading the login form');
      await pause(500);
    }
    const guard = async () => {
      const state = await snapshot();
      assert.ok(isTrustedNavigationUrl(state.url), 'Untrusted Safari credential origin');
      assert.ok(!state.signals.challenge && !state.signals.consent && !state.signals.accountAction, 'ST interaction is required');
      const form = await evaluate(`
        const username = document.querySelector('input[name="username"]');
        const password = document.querySelector('input[name="password"]');
        const form = username?.form;
        const submit = document.querySelector('#loginSubmit');
        return {action: form?.action || '', method: form?.method || '',
          sameForm: Boolean(form && password?.form === form && submit?.form === form),
          submitters: form ? [...form.elements].filter(control => !control.disabled &&
            ((control.tagName === 'BUTTON' && control.type === 'submit') ||
             (control.tagName === 'INPUT' && ['submit', 'image'].includes(control.type))))
            .map(control => ({action: control.hasAttribute('formaction') ? control.formAction : form.action,
              method: control.hasAttribute('formmethod') ? control.formMethod : form.method})) : []};`);
      assert.ok(validateCredentialForm(form, state.url, info.casLoginUrl, version), 'Safari credential form failed validation');
    };
    await guard();
    console.error('Safari MCP reached a fully loaded, validated ST credential form');
    const content = decode(await tool('get_page_content', { includeURLs: false, region: 'entire_page' })).content;
    assert.equal(typeof content, 'string', 'Safari did not return inline credential controls');
    const label = await evaluate('return document.querySelector("#loginSubmit").textContent.trim();');
    const contentLines = content.split('\n');
    const candidates = ['username', 'password'].map(name => contentLines.filter(line =>
      /\binput uid=\d+\b/.test(line) && new RegExp(`\\bname=${name}(?:\\s|$)`).test(line)));
    candidates.push(contentLines.filter(line => /\bbutton uid=\d+\b/.test(line) && line.includes(`'${label}'`)));
    assert.ok(candidates.every(matches => matches.length === 1), 'Safari did not expose unique credential controls');
    const controls = candidates.map(matches => matches[0].match(/\buid=(\d+)/)[1]);
    if (!username && !password) { await reportNetwork(); return; }
    for (const [index, value] of [[0, username], [1, password]]) {
      await guard();
      await tool('page_interactions', { interactions: [{ type: 'type', node: controls[index], value,
        replaceAll: true, purpose: 'Fill the validated ST credential control' }] });
    }
    await guard();
    console.error('Submitting the validated ST form once with Safari MCP');
    submitted = true;
    await tool('page_interactions', { interactions: [{ type: 'click', node: controls[2], purpose: 'Submit the validated ST login form' }] });
    const postDeadline = Date.now() + 120000;
    let returnedToProduct = false;
    while (Date.now() < postDeadline) {
      const state = await snapshot();
      assert.ok(isTrustedNavigationUrl(state.url) && !wrongProductReturn(state.url, version), 'ST left the requested official flow');
      if (state.signals.challenge || state.signals.consent || state.signals.accountAction) {
        console.error(JSON.stringify({ ...pageRouteDiagnostic(state.url), signals: state.signals }));
        throw new Error('ST interaction is required');
      }
      if (pageRouteDiagnostic(state.url).routeClass === 'product-page' && !state.signals.usernameInput && !state.signals.passwordInput) {
        if (!returnedToProduct) console.error('Safari returned to the product page; waiting for official download initialization');
        returnedToProduct = true;
      }
      const tabs = decode(await tool('list_tabs'));
      const downloads = [];
      for (const tab of tabs) {
        const report = decode(await tool('list_network_requests', { tab_handle: tab.handle, filter: { url_substring: '/bin/st/s3-software-download' } }));
        downloads.push(...report.requests);
        if (matchesDownloadTarget(tab.url, info.downloadUrl, version)) downloads.push({ url: tab.url });
      }
      const frames = await evaluate(`return [...document.querySelectorAll('iframe[src]')].map(frame => frame.src);`);
      for (const url of frames) if (matchesDownloadTarget(url, info.downloadUrl, version)) downloads.push({ url });
      if (downloads.length) {
        assert.ok(downloads.every(item => matchesDownloadTarget(item.url, info.downloadUrl, version)), 'ST requested a different installer target');
        const filename = expectedFilename(downloads[0].url);
        assert.ok(downloads.every(item => expectedFilename(item.url) === filename), 'ST selected conflicting installer filenames');
        assert.ok(!existingFiles.has(filename), 'The installer filename already exists; preserving it');
        console.error(JSON.stringify({ officialDownload: true, filename, statuses: downloads.map(item => item.status) }));
        // Keep the official browser transfer alive while observing completion.
        const deadline = Date.now() + 20 * 60 * 1000;
        while (Date.now() < deadline) {
          const file = path.join(downloadDirectory, filename);
          if (fs.existsSync(file) && !fs.existsSync(`${file}.download`)) {
            const stat = fs.lstatSync(file);
            assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size > 1024 * 1024, 'Invalid completed installer file');
            execFileSync('unzip', ['-t', file], { stdio: 'pipe' });
            console.error(JSON.stringify({ installerZipVerified: true, filename, bytes: stat.size }));
            return;
          }
          console.error('Waiting for the official Safari ZIP transfer to complete');
          await pause(10000);
        }
        throw new Error('Safari ZIP transfer did not finish');
      }
      const report = decode(await tool('list_network_requests', { filter: { method: 'POST', url_substring: 'my.st.com/cas/login' } }));
      if (report.requests.some(item => [401, 403].includes(item.status))) {
        await reportNetwork();
        throw new Error('ST rejected the Safari login request; no automatic retry');
      }
      await pause(1000);
    }
    await reportNetwork();
    const structure = await evaluate(`return {ready:document.readyState,forms:document.forms.length,
      samlResponse:!!document.querySelector('input[name="SAMLResponse"]'),
      samlRequest:!!document.querySelector('input[name="SAMLRequest"]'),
      scripts:document.scripts.length,bodyChildren:document.body?.children.length || 0};`);
    console.error(JSON.stringify({ structure }));
    const frames = await evaluate(`return [...document.querySelectorAll('iframe[src]')].map(frame => frame.src);`);
    console.error(JSON.stringify({ frames: frames.map(pageRouteDiagnostic) }));
    throw new Error('Safari login return timed out; no automatic retry');
  } finally {
    if (submitted) await reportNetwork().catch(() => {});
    try { for (const tab of decode(await tool('list_tabs'))) await tool('close_tab', { handle: tab.handle }); } catch {}
    driver.kill();
    lines.close();
    for (const waiter of pending.values()) clearTimeout(waiter.timer);
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
