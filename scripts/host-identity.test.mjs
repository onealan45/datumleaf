import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { getHostIdentity, normalizeSmbiosUuid } from './host-identity.mjs';

const uuid = 'a1b2c3d4-5678-9abc-def0-123456789abc';
const otherUuid = 'b1b2c3d4-5678-9abc-def0-123456789abc';
const sha = value => createHash('sha256').update(value).digest('hex');
const unavailable = error => error.code === 'HOST_IDENTITY_UNAVAILABLE';

test('SMBIOS UUID normalization gives casing, braces and command line endings one identity', () => {
  for (const value of [uuid, uuid.toUpperCase(), ' \r\n' + uuid + '\r\n', '{' + uuid.toUpperCase() + '}']) {
    assert.equal(normalizeSmbiosUuid(value), uuid);
  }
});

test('missing, placeholder and ambiguous SMBIOS UUIDs are rejected without echoing their contents', () => {
  for (const value of [null, undefined, 12, '', ' ', 'not-a-uuid', uuid.replaceAll('-', ''),
    '00000000-0000-0000-0000-000000000000', '{FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF}',
    '{' + uuid, uuid + '}', '{{' + uuid + '}}', uuid + '\r\n' + otherUuid, uuid + ' unexpected']) {
    assert.throws(() => normalizeSmbiosUuid(value), error => unavailable(error)
      && error.message === 'Windows SMBIOS UUID is missing or invalid.');
  }
});

test('Windows identity uses the bounded CIM query and remains stable when hostname changes', async () => {
  const calls = [];
  const run = async (...args) => { calls.push(args); return { stdout: '{' + uuid.toUpperCase() + '}\r\n' }; };
  const first = await getHostIdentity({ platform: 'win32', run, getHostname: () => 'source-name' });
  const renamed = await getHostIdentity({ platform: 'win32', run, getHostname: () => 'renamed-machine' });
  assert.deepEqual(first, { hostId: sha(uuid), hostIdMethod: 'sha256-smbios-uuid-v1' });
  assert.deepEqual(renamed, first);
  assert(!JSON.stringify(first).includes(uuid));
  for (const [file, args, options] of calls) {
    assert.equal(file, 'powershell.exe');
    assert.deepEqual(args.slice(0, 4), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command']);
    assert.match(args[4], /Get-CimInstance -ClassName Win32_ComputerSystemProduct/);
    assert.match(args[4], /Select-Object -ExpandProperty UUID/);
    assert.equal(options.timeout, 30000);
    assert.equal(options.windowsHide, true);
    assert.equal(options.encoding, 'utf8');
    assert.equal(options.shell, undefined);
  }
});

test('different hardware UUIDs remain distinct when Windows images reuse the same hostname', async () => {
  const options = { platform: 'win32', getHostname: () => 'reused-runner-hostname' };
  const first = await getHostIdentity({ ...options, run: async () => ({ stdout: uuid }) });
  const second = await getHostIdentity({ ...options, run: async () => ({ stdout: otherUuid }) });
  assert.notEqual(first.hostId, second.hostId);
  assert.equal(first.hostIdMethod, second.hostIdMethod);
});

test('Windows query failures and timeouts refuse hostname fallback and sanitize subprocess output', async () => {
  let hostnameReads = 0;
  for (const code of ['ENOENT', 'ETIMEDOUT', 'CIM_ACCESS_DENIED']) {
    await assert.rejects(getHostIdentity({ platform: 'win32', getHostname: () => { hostnameReads++; return 'fallback'; },
      run: async () => { throw Object.assign(new Error(uuid), { code, stdout: uuid, stderr: uuid }); } }), error => {
      assert(unavailable(error));
      assert(!String(error).includes(uuid));
      assert.equal(error.stdout, undefined); assert.equal(error.stderr, undefined); assert.equal(error.cause, undefined);
      return true;
    });
  }
  assert.equal(hostnameReads, 0);
});

test('a successful Windows command with invalid UUID output also refuses fallback', async () => {
  let hostnameReads = 0;
  for (const stdout of ['', '00000000-0000-0000-0000-000000000000', 'FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF', uuid + '\n' + otherUuid]) {
    await assert.rejects(getHostIdentity({ platform: 'win32', run: async () => ({ stdout }),
      getHostname: () => { hostnameReads++; return 'fallback'; } }), unavailable);
  }
  assert.equal(hostnameReads, 0);
});

test('ordinary Linux reports retain hostname identity while hardware-required callers refuse it', async () => {
  let commands = 0, hostnameReads = 0;
  const options = { platform: 'linux', run: async () => { commands++; throw new Error('unexpected process'); },
    getHostname: () => { hostnameReads++; return 'linux-host'; } };
  assert.deepEqual(await getHostIdentity(options), { hostId: sha('linux-host'), hostIdMethod: 'sha256-hostname-v1' });
  assert.equal(hostnameReads, 1);
  await assert.rejects(getHostIdentity({ ...options, requireWindowsHardware: true }), unavailable);
  assert.equal(commands, 0); assert.equal(hostnameReads, 1);
});

test('a cold CIM timeout permits one bounded retry of the same hardware query', async () => {
  const calls = [];
  const result = await getHostIdentity({ platform: 'win32', requireWindowsHardware: true, run: async (...args) => {
    calls.push(args);
    if (calls.length === 1) throw Object.assign(new Error(uuid), { killed: true, signal: 'SIGTERM' });
    return { stdout: otherUuid };
  } });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], calls[0]);
  assert.deepEqual(result, { hostId: sha(otherUuid), hostIdMethod: 'sha256-smbios-uuid-v1' });
});

test('persistent timeout stops after two attempts and access refusals stop immediately', async () => {
  for (const [code, attempts] of [['ETIMEDOUT', 2], ['EACCES', 1], ['EPERM', 1], ['ENOENT', 1]]) {
    let calls = 0;
    await assert.rejects(getHostIdentity({ platform: 'win32', run: async () => {
      calls++;
      throw Object.assign(new Error(uuid), { code });
    } }), error => unavailable(error) && !String(error).includes(uuid));
    assert.equal(calls, attempts);
  }
});
