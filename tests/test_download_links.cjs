const test = require('node:test');
const assert = require('node:assert/strict');
const { parseVersionInfo, validateLoginUrl } = require('../.github/scripts/st-download-links');
const version = '1.22.0';
const service = 'https://www.st.com/en/development-tools/stm32cubeclt.license=fixture.product=STM32CubeCLT-Lnx.version=1.22.0.html';
const login = host => `https://${host}/cas/login?lang=en&service=${encodeURIComponent(service)}`;
const download = `/bin/st/s3-software-download?s3url=publish/STM32CubeCLT-Lnx/${version}/en/stm32cubeclt_${version}-Lin-x86_64.sh.zip`;
const html = url => `<a data-download-path="${download}" data-reg-required-link-path="${url.replaceAll('&', '&amp;')}">Download</a>`;

test('credential input requires an email login without modifying password characters', () => {
  const { validateCredentialInput } = require('../.github/scripts/st-download-links');
  assert.ok(validateCredentialInput('user@example.com', ' password with spaces '));
  for (const username of [undefined, '', 'account-name', ' user@example.com', 'user@example.com\n']) {
    assert.equal(validateCredentialInput(username, 'fixture-password'), false);
  }
  assert.equal(validateCredentialInput('user@example.com', ''), false);
});

test('accepts the current official www.st.com CAS host and historical my.st.com host', () => {
  for (const host of ['www.st.com', 'my.st.com']) {
    const info = parseVersionInfo(html(login(host)), version);
    assert.equal(info.casLoginUrl, login(host));
    assert.equal(info.downloadUrl, `https://www.st.com${download}`);
  }
});
test('rejects untrusted origins, unsafe paths, wrong products and wrong versions', () => {
  for (const url of [login('evil.example'), login('www.st.com.evil.example'), login('www.st.com').replace('https:', 'http:'),
    login('www.st.com').replace('/cas/login', '/cas/login-other'),
    `https://www.st.com/cas/login?service=${encodeURIComponent('https://evil.example/en/development-tools/stm32cubeclt.html')}`,
    login('www.st.com').replace('1.22.0', '1.21.0'), login('www.st.com').replace('STM32CubeCLT-Lnx', 'STM32CubeCLT-Win')]) {
    assert.equal(validateLoginUrl(url, version), null);
    assert.throws(() => parseVersionInfo(html(url), version), { nonRetryable: true });
  }
});
test('does not treat arbitrary official product pages as credential forms', () => {
  assert.equal(validateLoginUrl('https://www.st.com/en/development-tools/stm32cubeclt.html', version, true), null);
  assert.ok(validateLoginUrl('https://my.st.com/cas/login', version, true));
  assert.equal(validateLoginUrl('https://my.st.com/cas/login', version), null);
});
test('chooses the exact Linux version instead of a nearest unrelated CAS row', () => {
  const other = login('my.st.com').replace('1.22.0', '1.21.0');
  assert.equal(parseVersionInfo(html(other) + html(login('www.st.com')), version).casLoginUrl, login('www.st.com'));
});

test('missing installer diagnostics identify the requested row without exposing attribute values', () => {
  const markup = `<a data-download-path="" data-reg-required-link-path="${login('www.st.com')}" data-session="private-value">Download</a>` +
    `<a data-other-version="private-value" data-reg-required-link-path="${login('www.st.com').replace(version, '1.21.0')}">Other</a>`;
  assert.throws(() => parseVersionInfo(markup, version), error => {
    assert.match(error.message, /"attributes":\["data-download-path","data-reg-required-link-path","data-session"\]/);
    assert.match(error.message, /"publicPaths":\[\]/);
    assert.ok(!error.message.includes('private-value'));
    assert.ok(!error.message.includes('data-other-version'));
    return true;
  });
});

test('encrypted installer metadata preserves the exact official authentication flow', () => {
  const row = `<div data-reg-required-link-path="${login('www.st.com')}" data-dl-path-encrypted="opaque-private-value"></div>`;
  assert.deepEqual(parseVersionInfo(row, version), { downloadUrl: null, casLoginUrl: login('www.st.com') });
  assert.throws(() => parseVersionInfo(row.replace(version, '1.21.0'), version));
  assert.throws(() => parseVersionInfo(row.replace('opaque-private-value', ''), version));
  assert.throws(() => parseVersionInfo(row.replace('www.st.com/cas', 'evil.example/cas'), version));
});


test('untrusted redirect diagnostics omit secrets and are not retried', () => {
  const { authenticationRedirectError, loginUrlRejectionReason } = require('../.github/scripts/st-download-links');
  const error = authenticationRedirectError('https://user:secret@my.st.com/changed?token=secret#secret', 'https://my.st.com/submit?token=secret', version);
  assert.equal(error.nonRetryable, true);
  assert.match(error.message, /discoveryReason=authority/);
  assert.match(error.message, /page=https:\/\/my.st.com\/\[redacted-path\]/);
  assert.ok(!error.message.includes('secret'));
  assert.equal(loginUrlRejectionReason('https://my.st.com/cas/login', version), 'none');
  assert.equal(loginUrlRejectionReason('https://my.st.com/changed', version), 'path');
  assert.equal(loginUrlRejectionReason('https://evil.example/cas/login', version), 'host');
  assert.equal(loginUrlRejectionReason(login('www.st.com'), '1.21.0'), 'product_version');
});


test('CAS diagnostics redact matrix sessions and arbitrary path secrets', () => {
  const { sanitizedLocation, authenticationRedirectError } = require('../.github/scripts/st-download-links');
  assert.equal(sanitizedLocation('https://my.st.com/cas/login;jsessionid=secret?ticket=secret'), 'https://my.st.com/cas/login');
  assert.equal(sanitizedLocation('https://my.st.com/cas/secret/login'), 'https://my.st.com/[redacted-path]');
  const service = encodeURIComponent('https://user:secret@service.st.com:8443/secret?ticket=secret');
  const error = authenticationRedirectError(`https://my.st.com/cas/login?service=${service}`, 'https://my.st.com/cas/login;jsessionid=secret', version);
  assert.ok(!error.message.includes('secret'));
  assert.match(error.message, /service.st.com:8443/);
  assert.match(error.message, /"userinfoPresent":true/);
  assert.equal(error.nonRetryable, true);
});

test('runtime CAS supports only the observed official intermediate service', () => {
  const { validateRuntimeCasUrl } = require('../.github/scripts/st-download-links');
  const runtime = service => `https://my.st.com/cas/login?service=${encodeURIComponent(service)}`;
  const initial = login('www.st.com');
  const official = runtime('https://my.st.com/fixture-sso-service');
  assert.ok(validateRuntimeCasUrl(official, initial, version));
  assert.equal(validateLoginUrl(official, version), null, 'discovery must remain version-bound');
  assert.equal(validateRuntimeCasUrl(official, initial, '1.21.0'), null);
  assert.equal(validateRuntimeCasUrl(official, 'https://evil.example/cas/login', version), null);
  for (const service of ['http://my.st.com/sso', 'https://evil.example/sso', 'https://my.st.com.evil.example/sso', 'https://my.st.com:8443/sso', 'https://user:secret@my.st.com/sso', 'https://www.st.com/arbitrary']) {
    assert.equal(validateRuntimeCasUrl(runtime(service), initial, version), null, service);
  }
  for (const url of ['https://evil.example/cas/login', 'https://my.st.com/account', 'http://my.st.com/cas/login', 'https://my.st.com:8443/cas/login', 'https://user:secret@my.st.com/cas/login']) {
    assert.equal(validateRuntimeCasUrl(url, initial, version), null, url);
  }
});

test('credential form action must stay on the current approved CAS origin and route', () => {
  const { validateCredentialFormAction } = require('../.github/scripts/st-download-links');
  const initial = login('www.st.com');
  const page = `https://my.st.com/cas/login?service=${encodeURIComponent('https://my.st.com/fixture-sso-service')}`;
  for (const action of ['/cas/login', '/cas/login;jsessionid=SYNTHETIC_ONLY']) {
    assert.ok(validateCredentialFormAction(action, page, initial, version));
  }
  for (const action of ['https://evil.example/cas/login', 'https://www.st.com/cas/login', 'http://my.st.com/cas/login', 'https://user:secret@my.st.com/cas/login', '/other', '/cas/login;evil=secret', '/cas/login;jsessionid=secret/other', '/cas/login?service=https://evil.example/sso']) {
    assert.equal(validateCredentialFormAction(action, page, initial, version), false, action);
  }
});

test('form submission overrides cannot redirect credentials or use GET', () => {
  const { validateCredentialForm, isTrustedNavigationUrl } = require('../.github/scripts/st-download-links');
  const initial = login('www.st.com');
  const page = 'https://my.st.com/cas/login';
  const form = { sameForm: true, action: page, method: 'post', submitters: [] };
  assert.ok(validateCredentialForm(form, page, initial, version));
  for (const override of [{ action: 'https://evil.example/cas/login', method: 'post' }, { action: page, method: 'get' }]) {
    assert.equal(validateCredentialForm({ ...form, submitters: [override] }, page, initial, version), false);
  }
  assert.equal(validateCredentialForm({ ...form, method: 'get' }, page, initial, version), false);
  assert.equal(validateCredentialForm({ ...form, sameForm: false }, page, initial, version), false);
  assert.ok(isTrustedNavigationUrl(page));
  for (const url of ['https://evil.example/', 'http://my.st.com/', 'https://my.st.com:8443/', 'https://secret@my.st.com/']) assert.equal(isTrustedNavigationUrl(url), false);
});

test('credential guard diagnostic identifies form and navigation failures without values', () => {
  const { credentialGuardDiagnostic } = require('../.github/scripts/st-download-links');
  const page = `https://my.st.com/cas/login?service=${encodeURIComponent('https://my.st.com/private-secret')}`;
  const form = { sameForm: true, usernamePresent: true, passwordPresent: true, method: 'post', action: '/cas/login;jsessionid=secret', submitters: [] };
  const clean = credentialGuardDiagnostic(form, page, login('www.st.com'), version, true);
  assert.equal(clean.runtimePageValid, true);
  assert.equal(clean.formActionValid, true);
  assert.equal(clean.postMethod, true);
  assert.equal(clean.trustedNavigation, true);
  assert.ok(!JSON.stringify(clean).includes('secret'));
  const bad = credentialGuardDiagnostic({ ...form, sameForm: false, passwordPresent: false, method: 'get', submitters: [{ action: 'https://evil.example/secret', method: 'get' }] }, page, login('www.st.com'), version, false);
  for (const field of ['sameForm', 'passwordPresent', 'postMethod', 'trustedNavigation', 'submitterMethodsValid', 'submitterActionsValid']) assert.equal(bad[field], false);
  assert.equal(bad.submitterCount, 1);
  assert.ok(!JSON.stringify(bad).includes('secret'));
  assert.ok(Object.values(bad).every(value => typeof value === 'boolean' || typeof value === 'number'));
});


test('discovery reason is labeled separately from runtime credential rejection', () => {
  const { authenticationRedirectError, validateRuntimeCasUrl } = require('../.github/scripts/st-download-links');
  const page = `https://my.st.com/cas/login?service=${encodeURIComponent('https://my.st.com/fixture')}`;
  assert.ok(validateRuntimeCasUrl(page, login('www.st.com'), version));
  const error = authenticationRedirectError(page, '/cas/login', version);
  assert.match(error.message, /discoveryReason=service_origin/);
  assert.ok(!error.message.includes('; reason='));
});

test('navigation diagnostics expose origins but never credential-bearing URL components', () => {
  const { navigationOriginDiagnostic } = require('../.github/scripts/st-download-links');
  const result = navigationOriginDiagnostic('https://user:secret@intermediate.example:8443/secret;jsessionid=secret?ticket=secret#secret');
  assert.deepEqual(result, { origin: 'https://intermediate.example:8443', protocol: 'https:', portPresent: true, userinfoPresent: true });
  assert.ok(!JSON.stringify(result).includes('secret'));
  assert.equal(navigationOriginDiagnostic('data:text/html,secret').origin, 'non-http-origin');
  assert.equal(navigationOriginDiagnostic('secret').origin, 'invalid-url');
});


test('observed ST SSO bridge is navigation-only, never a credential or discovery target', () => {
  const { isTrustedNavigationUrl, validateRuntimeCasUrl, validateCredentialFormAction } = require('../.github/scripts/st-download-links');
  assert.equal(isTrustedNavigationUrl('https://sso.st.com/fixture'), true);
  for (const url of ['http://sso.st.com/fixture', 'https://sso.st.com:8443/fixture', 'https://secret@sso.st.com/fixture', 'https://sso.st.com.evil.example/fixture', 'https://other.st.com/fixture']) assert.equal(isTrustedNavigationUrl(url), false);
  assert.equal(validateLoginUrl(login('sso.st.com'), version), null);
  assert.equal(validateRuntimeCasUrl('https://sso.st.com/cas/login', login('www.st.com'), version), null);
  assert.equal(validateCredentialFormAction('https://sso.st.com/cas/login', 'https://my.st.com/cas/login', login('www.st.com'), version), false);
});

test('response diagnostics classify canonical routes without values or header filenames', () => {
  const { pageRouteDiagnostic, responseDiagnostic } = require('../.github/scripts/st-download-links');
  assert.deepEqual(pageRouteDiagnostic('https://my.st.com/cas/login;jsessionid=secret?ticket=secret'), { origin: 'https://my.st.com', routeClass: 'cas-login' });
  const diagnostic = responseDiagnostic(401, { 'content-type': 'application/json; token=secret', 'content-disposition': 'attachment; filename=secret.zip' }, 'https://www.st.com/bin/st/s3-software-download?s3url=secret');
  assert.equal(diagnostic.status, 401);
  assert.equal(diagnostic.routeClass, 'download-endpoint');
  assert.equal(diagnostic.contentType, 'application/json');
  assert.equal(diagnostic.attachment, true);
  assert.ok(!JSON.stringify(diagnostic).includes('secret'));
  assert.equal(responseDiagnostic(200, { 'content-type': 'secret' }, 'https://www.st.com/secret').contentType, 'other');
});


test('footer license or CAPTCHA mentions are diagnostic only, not pending interaction proof', () => {
  const { postSubmissionBlocked } = require('../.github/scripts/st-download-links');
  const footer = { license: true, challenge: true, usernameInput: false, passwordInput: false };
  assert.equal(postSubmissionBlocked('https://www.st.com/product', true, footer), false);
  assert.equal(postSubmissionBlocked('https://www.st.com/product', false, footer), true);
  assert.equal(postSubmissionBlocked('https://my.st.com/cas/login;jsessionid=secret', true, footer), true);
  assert.equal(postSubmissionBlocked('https://www.st.com/product', true, { ...footer, usernameInput: true, passwordInput: true }), true);
});

const { matchesDownloadTarget, expectedFilename, navigationResponseDiagnostic, wrongProductReturn } = require('../.github/scripts/st-download-flow');
test('retained official download event binds a transient transfer to its version and target', () => {
  const { readDownloadEvent } = require('../.github/scripts/st-download-flow');
  const vm = require('node:vm');
  const read = event => vm.runInNewContext(`(${readDownloadEvent})()`, {
    window: { STFED: { getSoftware: { _state: { dlEvents: { start: event } } } } },
    location: { href: 'https://www.st.com/en/development-tools/stm32cubeclt.html' }, URL,
  });
  assert.equal(read({}), null);
  const event = read({ downloadPath: download, version });
  assert.equal(event.version, version);
  assert.equal(event.url, `https://www.st.com${download}`);
  assert.ok(matchesDownloadTarget(event.url, null, event.version));
  assert.equal(matchesDownloadTarget(read({ downloadPath: 'https://evil.example/file.zip', version }).url, null, version), false);
  assert.equal(matchesDownloadTarget(event.url, null, '1.23.0'), false);
});

test('version-suffixed Linux product paths require matching namespace, directory, and filename', () => {
  const resource = 'publish/STM32CubeCLT-Lnx-v1-23-0/1.23.0/en/stm32cubeclt_1.23.0-Lin-x86_64.sh.zip';
  const target = `https://www.st.com/bin/st/s3-software-download?s3url=${resource}`;
  assert.ok(matchesDownloadTarget(target, null, '1.23.0'));
  for (const changed of [target.replace('-v1-23-0', '-v1-22-0'),
    target.replace('/1.23.0/', '/1.22.0/'), target.replace('_1.23.0-', '_1.22.0-'),
    target.replace('CubeCLT-Lnx-', 'CubeCLT-Win-')]) {
    assert.equal(matchesDownloadTarget(changed, null, '1.23.0'), false);
    assert.equal(matchesDownloadTarget(changed, changed, '1.23.0'), false);
  }
  assert.equal(matchesDownloadTarget(target, target.replace('-v1-23-0', ''), '1.23.0'), false);
  const cas = 'https://www.st.com/cas/login?service=' + encodeURIComponent('https://www.st.com/en/development-tools/stm32cubeclt.license=1.product=STM32CubeCLT-Lnx.version=1.23.0.html');
  const row = `<a data-download-path="${target.slice('https://www.st.com'.length)}" data-reg-required-link-path="${cas}">Download</a>`;
  assert.equal(parseVersionInfo(row, '1.23.0').downloadUrl, target);
  assert.throws(() => parseVersionInfo(row.replace('_1.23.0-', '_1.22.0-'), '1.23.0'), /Download path not found/);
});
test('encrypted metadata allows only the requested official Linux installer after frontend resolution', () => {
  const target = `https://www.st.com${download}`;
  assert.ok(matchesDownloadTarget(`${target}&token=private`, null, version));
  for (const candidate of [target.replace(version, '1.21.0'), target.replace('Lnx', 'Win'),
    target.replace('www.st.com', 'evil.example'), `${target}&s3url=other`,
    target.replace('/en/stm32cubeclt_', '/en/other_'), target.replace('.sh.zip', '.exe'),
    target.replace('/en/stm32cubeclt_', '/en/../stm32cubeclt_'), target.replace('https:', 'http:')]) {
    assert.equal(matchesDownloadTarget(candidate, null, version), false);
  }
  assert.equal(matchesDownloadTarget(target, null), false);
});
test('binds browser-generated download requests to exact metadata target without reading session values', () => {
  const target = `https://www.st.com${download}`;
  assert.ok(matchesDownloadTarget(`${target}&token=private&guest=false&email=private&marker=private`, target, version));
  assert.equal(matchesDownloadTarget(target, target), false);
  for (const candidate of [target.replace(version, '1.21.0'), target.replace('Lnx', 'Win'),
    target.replace('www.st.com', 'evil.example'), `${target}&s3url=other`, target.replace('https:', 'http:')]) {
    assert.equal(matchesDownloadTarget(candidate, target, version), false);
  }
  assert.equal(expectedFilename(target), `stm32cubeclt_${version}-Lin-x86_64.sh.zip`);
  assert.throws(() => expectedFilename('https://www.st.com/?s3url=bad%22.sh.zip'));
});
test('HTTP response diagnostics use response origin even when browser page is an error', () => {
  const response = {
    request: () => ({ method: () => 'POST' }), status: () => 403,
    headers: () => ({ 'content-type': 'text/html', 'set-cookie': 'private' }),
    url: () => 'https://my.st.com/cas/login;jsessionid=private?ticket=private',
  };
  assert.deepEqual(navigationResponseDiagnostic(response), {
    method: 'POST', origin: 'https://my.st.com', routeClass: 'cas-login', status: 403,
    contentType: 'text/html', attachment: false,
  });
  assert.ok(!JSON.stringify(navigationResponseDiagnostic(response)).includes('private'));
});
test('version-bound return refuses nearby version or OS selectors', () => {
  assert.equal(wrongProductReturn(service, version), false);
  assert.equal(wrongProductReturn(service.replace(version, '1.21.0'), version), true);
  assert.equal(wrongProductReturn(service.replace('Lnx', 'Win'), version), true);
  assert.equal(wrongProductReturn('https://sso.st.com/intermediate', version), false);
});


test('a filename never overrides an untrusted route, wrong return version, or late failure', async () => {
  const { assertFlowState, waitForOfficialDownload, stopped } = require('../.github/scripts/st-download-flow');
  const current = { filename: 'expected.sh.zip', trustedNavigation: true };
  const page = { url: () => service };
  for (const state of [{ ...current, trustedNavigation: false }, { ...current, failure: stopped('late HTTP 403') }]) {
    assert.throws(() => assertFlowState(page, state, version), { nonRetryable: true });
    await assert.rejects(waitForOfficialDownload(page, () => state, { version }), { nonRetryable: true });
  }
  const wrongPage = { url: () => service.replace(version, '1.21.0') };
  await assert.rejects(waitForOfficialDownload(wrongPage, () => current, { version }), /different product or version/);
  assert.doesNotThrow(() => assertFlowState(page, current, version));
  current.failure = stopped('download canceled after start');
  assert.throws(() => assertFlowState(page, current, version), /canceled after start/);
});


test('public installer diagnostics omit authentication parameters and reject unrelated paths', () => {
  const { linuxInstallerPaths } = require('../.github/scripts/st-download-links');
  const resource = 'publish/STM32CubeCLT-Lnx/1.23.0/en/fixture.sh.zip';
  const markup = `<a data-download-path="/bin/st/s3-software-download?s3url=${resource}&amp;token=private-value"></a>` +
    `<a data-download-path="https://evil.example/bin/st/s3-software-download?s3url=${resource}"></a>` +
    '<a data-download-path="/bin/st/s3-software-download?s3url=private-value"></a>';
  assert.deepEqual(linuxInstallerPaths(markup), [resource]);
});
