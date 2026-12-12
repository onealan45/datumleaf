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
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        ({ stdout } = await run('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', uuidCommand],
          { encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 16384 }));
        break;
      } catch (error) {
        // A cold CIM provider can time out on a new runner. Never retry an
        // access refusal or include subprocess output in the identity error.
        const timeout = error?.code === 'ETIMEDOUT' || (error?.killed === true && typeof error?.code !== 'string');
        if (timeout && attempt === 1) continue;
        const reason = timeout ? ' (two 30-second query timeouts)'
          : ['ENOENT', 'EACCES', 'EPERM'].includes(error?.code) ? ' (' + error.code + ')' : '';
        throw identityError('Windows SMBIOS UUID could not be read' + reason + '. Hardware identity is required; no fallback is permitted.');
      }
    }
    return { hostId: sha256(normalizeSmbiosUuid(stdout)), hostIdMethod: 'sha256-smbios-uuid-v1' };
  }
  if (requireWindowsHardware) throw identityError('Cross-machine evidence requires Windows SMBIOS hardware identity.');
  return { hostId: sha256(getHostname()), hostIdMethod: 'sha256-hostname-v1' };
}
