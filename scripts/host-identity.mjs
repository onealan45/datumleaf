import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { promisify } from 'node:util';

const executeFile = promisify(execFile);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const identityError = message => Object.assign(new Error(message), { code: 'HOST_IDENTITY_UNAVAILABLE' });
const uuidCommand = "$ErrorActionPreference = 'Stop'; $uuids = @(Get-CimInstance -ClassName Win32_ComputerSystemProduct -ErrorAction Stop | Select-Object -ExpandProperty UUID); if ($uuids.Count -ne 1) { throw 'Expected one SMBIOS UUID.' }; [Console]::Write($uuids[0])";

export function normalizeSmbiosUuid(value) {
  if (typeof value !== 'string') throw identityError('Windows SMBIOS UUID is missing or invalid.');
  let uuid = value.trim().toLowerCase();
  if (uuid.startsWith('{') && uuid.endsWith('}')) uuid = uuid.slice(1, -1);
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(uuid)
      || /^(?:0+|f+)$/.test(uuid.replaceAll('-', ''))) {
    throw identityError('Windows SMBIOS UUID is missing or invalid.');
  }
  return uuid;
}

// Dependency injection is used by the unit test. Verifiers call this without
// replacing the real process/OS readers. A failed Windows read never degrades
// to hostname, a generated value, or a CI/boot/session identifier.
export async function getHostIdentity({ platform = process.platform, run = executeFile,
  getHostname = hostname, requireWindowsHardware = false } = {}) {
  if (platform === 'win32') {
    let stdout;
    try {
      ({ stdout } = await run('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', uuidCommand],
        { encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 16384 }));
    } catch (error) {
      // Child-process errors may include stdout/stderr. Do not expose a raw
      // hardware UUID through an error, its cause, or a failure report.
      const reason = error?.killed === true || error?.code === 'ETIMEDOUT' ? ' (query timeout after 30 seconds)'
        : ['ENOENT', 'EACCES', 'EPERM'].includes(error?.code) ? ' (' + error.code + ')' : '';
      throw identityError('Windows SMBIOS UUID could not be read' + reason + '. Hardware identity is required; no fallback is permitted.');
    }
    return { hostId: sha256(normalizeSmbiosUuid(stdout)), hostIdMethod: 'sha256-smbios-uuid-v1' };
  }
  if (requireWindowsHardware) throw identityError('Cross-machine evidence requires Windows SMBIOS hardware identity.');
  return { hostId: sha256(getHostname()), hostIdMethod: 'sha256-hostname-v1' };
}
