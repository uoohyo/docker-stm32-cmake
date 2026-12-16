const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { acceptInstaller, readPageState } = require('../.github/scripts/download-cubeclt');

test('page reads recover from a transient context loss only while tabs stay trusted', async () => {
  const url = 'https://www.st.com/en/development-tools/stm32cubeclt.product=STM32CubeCLT-Lnx.version=1.22.0.html';
  const state = { url, signals: {} };
  let reads = 0;
  const read = async () => {
    if (++reads === 1) throw new Error('context unavailable');
    return state;
  };
  assert.equal(await readPageState(read, async () => [{ url }], '1.22.0'), null);
  assert.equal(await readPageState(read, async () => [{ url }], '1.22.0'), state);
  assert.equal(reads, 2);

  for (const tabs of [[], [{ url: 'https://evil.example/' }], [{ url: url.replace('1.22.0', '1.23.0') }]]) {
    reads = 0;
    await assert.rejects(readPageState(async () => { reads++; throw new Error('context unavailable'); },
      async () => tabs, '1.22.0'), /trusted/);
    assert.equal(reads, 1);
  }
  await assert.rejects(readPageState(async () => ({ url: 'https://evil.example/' }),
    async () => [{ url }], '1.22.0'), /trusted/);
});

test('only a complete, valid ZIP is transferred without overwriting another file', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'safari-installer-'));
  const source = path.join(root, 'installer.sh.zip');
  const output = path.join(root, 'artifact');
  try {
    fs.writeFileSync(path.join(root, 'installer.sh'), randomBytes(1100000));
    execFileSync('zip', ['-q', source, 'installer.sh'], { cwd: root });
    fs.mkdirSync(`${source}.download`);
    assert.throws(() => acceptInstaller(source, output), /incomplete/);
    assert.ok(!fs.existsSync(output));
    fs.rmdirSync(`${source}.download`);

    const link = path.join(root, 'link.sh.zip');
    fs.symlinkSync(source, link);
    assert.throws(() => acceptInstaller(link, output), /regular file/);
    assert.ok(fs.existsSync(source));

    fs.mkdirSync(output);
    const destination = path.join(output, path.basename(source));
    fs.writeFileSync(destination, 'keep');
    assert.throws(() => acceptInstaller(source, output), /EEXIST/);
    assert.equal(fs.readFileSync(destination, 'utf8'), 'keep');
    assert.ok(fs.existsSync(source));
    fs.unlinkSync(destination);

    const bytes = fs.readFileSync(source);
    assert.equal(acceptInstaller(source, output), destination);
    assert.deepEqual(fs.readFileSync(destination), bytes);
    assert.ok(!fs.existsSync(source));

    fs.writeFileSync(source, randomBytes(1100000));
    assert.throws(() => acceptInstaller(source, path.join(root, 'invalid')), /ZIP integrity/);
    assert.ok(fs.existsSync(source));
    assert.ok(!fs.existsSync(path.join(root, 'invalid')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
