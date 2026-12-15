#!/usr/bin/env node
'use strict';

const { spawn } = require('node:child_process');
const net = require('node:net');
const assert = require('node:assert/strict');
const { parseVersionInfo, validateCredentialInput, validateCredentialForm,
  isTrustedNavigationUrl, pageRouteDiagnostic } = require('./st-download-links');
const { readFlowSignals, wrongProductReturn } = require('./st-download-flow');

const version = process.env.CUBECLT_VERSION;
const username = process.env.ST_USERNAME;
const password = process.env.ST_PASSWORD;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  assert.match(version || '', /^\d+\.\d+\.\d+$/);
  if (username || password) assert.ok(validateCredentialInput(username, password), 'Invalid ST credential inputs');
  const listener = net.createServer();
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const driver = spawn('/usr/bin/safaridriver', ['--port', String(port)], { stdio: 'ignore' });
  let session;
  const request = async (method, route, data) => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, {
      method, headers: { 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(70000),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(`Safari WebDriver command failed: ${response.status} ${result.value?.error || 'unknown'}`);
    return result.value;
  };
  const command = (method, route, data) => request(method, `/session/${session}${route}`, data);
  const evaluate = script => command('POST', '/execute/sync', { script, args: [] });
  const snapshot = () => evaluate(`return {url: location.href, signals: (${readFlowSignals})()};`);
  try {
    for (let attempt = 0; ; attempt++) {
      try { await request('GET', '/status'); break; }
      catch { if (attempt === 25) throw new Error('Safari driver did not start'); await pause(200); }
    }
    session = (await request('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } })).sessionId;
    assert.ok(session, 'Safari did not create an isolated session');
    await command('POST', '/timeouts', { pageLoad: 60000, script: 15000 });
    await command('POST', '/url', { url: 'https://www.st.com/content/st_com/en/products/development-tools/software-development-tools/stm32-software-development-tools/stm32-ides/stm32cubeclt.sw-versions-nli.html' });
    const info = parseVersionInfo(await command('GET', '/source'), version);
    await command('POST', '/url', { url: info.casLoginUrl });
    const deadline = Date.now() + 45000;
    while (!(await snapshot()).signals.usernameInput) {
      assert.ok(Date.now() < deadline, 'Safari product SSO did not reach the login form');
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
    console.error('Safari product SSO reached a validated credential form');
    if (!username && !password) return;
    for (const [selector, value] of [['input[name="username"]', username], ['input[name="password"]', password]]) {
      await guard();
      const element = await command('POST', '/element', { using: 'css selector', value: selector });
      const id = element['element-6066-11e4-a52e-4f735466cecf'];
      await command('POST', `/element/${id}/value`, { text: value });
    }
    await guard();
    const submit = await command('POST', '/element', { using: 'css selector', value: '#loginSubmit' });
    console.error('Submitting the validated ST form once with Safari');
    await command('POST', `/element/${submit['element-6066-11e4-a52e-4f735466cecf']}/click`, {});
    const postDeadline = Date.now() + 90000;
    while (Date.now() < postDeadline) {
      const state = await snapshot();
      assert.ok(isTrustedNavigationUrl(state.url) && !wrongProductReturn(state.url, version), 'ST left the requested official flow');
      if (state.signals.challenge || state.signals.consent || state.signals.accountAction) {
        console.error(JSON.stringify({ ...pageRouteDiagnostic(state.url), signals: state.signals }));
        throw new Error('ST requires an account, consent, or verification interaction');
      }
      if (pageRouteDiagnostic(state.url).routeClass === 'product-page' && !state.signals.usernameInput && !state.signals.passwordInput) {
        console.error('Safari returned to the product page; installer retrieval remains unverified');
        return;
      }
      await pause(500);
    }
    const state = await snapshot();
    console.error(JSON.stringify({ ...pageRouteDiagnostic(state.url), signals: state.signals }));
    const errorPage = await evaluate(`
      const text = document.body?.innerText || '';
      return {
        accessDenied: /access denied/i.test(text), forbidden: /forbidden/i.test(text),
        http403: /(?:HTTP|Error|Status)[ :_-]*403/i.test(text),
        invalidCredentials: /invalid (?:username or password|credentials)|incorrect (?:username or password|password)/i.test(text),
        accountLocked: /account (?:is )?locked/i.test(text),
        serviceUnavailable: /service unavailable|bad gateway|gateway timeout/i.test(text),
        bodyEmpty: text.trim().length === 0,
        status: performance.getEntriesByType('navigation')[0]?.responseStatus || null,
      };`);
    console.error(JSON.stringify({ errorPage }));
    throw new Error('Safari did not complete the login return within 90 seconds; no automatic retry');
  } finally {
    if (session) await command('DELETE', '').catch(() => {});
    driver.kill();
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
