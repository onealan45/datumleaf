const MAX_COUNT = 10_001;
const MAX_FILE_BYTES = 160 * 1024 * 1024;
const MAX_TOTAL_BYTES = 256 * 1024 * 1024;
const MAX_NAME_UNITS = 255;
export const MAX_ZIP_BYTES = MAX_TOTAL_BYTES + MAX_COUNT * (30 + 46 + 2 * MAX_NAME_UNITS * 3) + 22;

function failure(code, message, cause) {
  return Object.assign(new Error(message, { cause }), { code });
}

function isSafeName(value) {
  if (typeof value !== 'string' || value.length > MAX_NAME_UNITS || value !== value.trim()) return false;
  const match = /^(.+)\.(?:dpart|dasm)$/i.exec(value);
  return !!match && /[^.\s]/.test(match[1])
    && !/[<>:"/\\|?*\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value)
    && !/^(con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *\./i.test(value);
}

export function safeName(value) {
  if (!isSafeName(value)) {
    throw failure('INVALID_NAME', '請使用有效的 .dpart 或 .dasm 檔名，不可包含路徑或系統保留名稱。');
  }
  return value;
}

function checkCount(count) {
  if (count > MAX_COUNT) throw failure('SIZE_LIMIT', '單次最多可處理 10,001 個檔案。');
}

function checkNames(names, bundle = false) {
  checkCount(names.length);
  const seen = new Set();
  let assemblies = 0;
  for (const name of names) {
    const key = safeName(name).normalize('NFC').toUpperCase();
    if (seen.has(key)) throw failure('DUPLICATE_NAME', '檔名重複或僅大小寫不同，請重新命名「' + name + '」。');
    seen.add(key);
    if (key.endsWith('.DASM')) assemblies++;
  }
  if (bundle && (assemblies !== 1 || names.length < 2)) {
    throw failure('INVALID_BUNDLE', '封裝檔必須包含一個 .dasm 組立檔和至少一個 .dpart 零件檔。');
  }
}

function addSize(total, size) {
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_FILE_BYTES || total + size > MAX_TOTAL_BYTES) {
    throw failure('SIZE_LIMIT', '單檔上限為 160 MiB，全部檔案合計上限為 256 MiB。');
  }
  return total + size;
}

function checkFiles(files, bundle = false) {
  checkNames([...files.keys()], bundle);
  let total = 0;
  for (const data of files.values()) {
    if (!(data instanceof Uint8Array)) throw new TypeError('檔案內容必須是 Uint8Array。');
    total = addSize(total, data.length);
  }
}

function equalBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

function zipHeaders(name, data, offset) {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = crcTable[(crc ^ data[i]) & 255] ^ (crc >>> 8);
  const local = new Uint8Array(30 + name.length);
  const header = new DataView(local.buffer);
  header.setUint32(0, 0x04034b50, true);
  header.setUint16(4, 20, true);
  header.setUint16(6, 0x0800, true);
  header.setUint16(12, 33, true);
  header.setUint32(14, crc ^ 0xffffffff, true);
  header.setUint32(18, data.length, true);
  header.setUint32(22, data.length, true);
  header.setUint16(26, name.length, true);
  local.set(name, 30);
  const central = new Uint8Array(46 + name.length);
  const record = new DataView(central.buffer);
  record.setUint32(0, 0x02014b50, true);
  record.setUint16(4, 20, true);
  central.set(local.subarray(4, 30), 6);
  record.setUint32(42, offset, true);
  central.set(name, 46);
  return { local, central };
}

export function packFiles(files) {
  checkFiles(files, true);
  const encoder = new TextEncoder();
  const entries = [];
  let offset = 0;
  let directorySize = 0;
  for (const [name, data] of files) {
    const { local, central } = zipHeaders(encoder.encode(name), data, offset);
    entries.push({ local, central, data });
    offset += local.length + data.length;
    directorySize += central.length;
  }
  const zip = new Uint8Array(offset + directorySize + 22);
  let position = 0;
  let directory = offset;
  for (const { local, central, data } of entries) {
    zip.set(local, position);
    zip.set(data, position + local.length);
    zip.set(central, directory);
    position += local.length + data.length;
    directory += central.length;
  }
  const end = new DataView(zip.buffer, directory);
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return zip;
}

export function unpackFiles(zip) {
  const invalid = () => failure('INVALID_ZIP', 'ZIP 已損毀或格式不符，請選擇 Datumleaf 匯出的無壓縮封裝檔。');
  if (!(zip instanceof Uint8Array) || zip.length < 22) throw invalid();
  if (zip.length > MAX_ZIP_BYTES) throw failure('SIZE_LIMIT', 'ZIP 超過封裝檔大小上限。');
  const view = new DataView(zip.buffer, zip.byteOffset, zip.length);
  const end = zip.length - 22;
  const count = view.getUint16(end + 10, true);
  const start = view.getUint32(end + 16, true);
  checkCount(count);
  if (view.getUint32(end, true) !== 0x06054b50 || view.getUint32(end + 4, true) !== 0
    || view.getUint16(end + 8, true) !== count || view.getUint16(end + 20, true) !== 0
    || start + view.getUint32(end + 12, true) !== end) throw invalid();

  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const entries = [];
  let position = 0;
  let directory = start;
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (position + 30 > start || directory + 46 > end) throw invalid();
    const size = view.getUint32(position + 22, true);
    const length = view.getUint16(position + 26, true);
    const payload = position + 30 + length;
    total = addSize(total, size);
    if (length > MAX_NAME_UNITS * 3 || payload + size > start || directory + 46 + length > end) throw invalid();
    const name = zip.subarray(position + 30, payload);
    const data = zip.subarray(payload, payload + size);
    const { local, central } = zipHeaders(name, data, position);
    if (!equalBytes(local, zip.subarray(position, payload))
      || !equalBytes(central, zip.subarray(directory, directory + central.length))) throw invalid();
    try {
      entries.push([decoder.decode(name), data]);
    } catch {
      throw invalid();
    }
    position = payload + size;
    directory += central.length;
  }
  if (position !== start || directory !== end) throw invalid();
  checkNames(entries.map(([name]) => name), true);
  return new Map(entries);
}

async function parallelRead(items, read) {
  const result = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      try {
        result[index] = await read(items[index]);
      } catch (error) {
        next = items.length;
        throw error;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, items.length) }, worker));
  return result;
}

function conflict(name) {
  return failure('FILE_CONFLICT', '「' + name + '」已存在、已變更或已移除。請重新載入或另存到其他資料夾。');
}

async function readBytes(file, name) {
  if (file.name !== name) throw conflict(name);
  const data = new Uint8Array(await file.arrayBuffer());
  if (data.length !== file.size) throw conflict(name);
  return data;
}

export async function readFiles(fileList) {
  checkCount(fileList.length);
  const files = Array.from(fileList);
  checkNames(files.map(file => file.name));
  let total = 0;
  for (const file of files) total = addSize(total, file.size);
  return new Map(await parallelRead(files, async file => [file.name, await readBytes(file, file.name)]));
}

export async function listFolder(directory) {
  const names = [];
  for await (const [name, handle] of directory.entries()) {
    if (handle.kind !== 'file' || !isSafeName(name)) continue;
    names.push(name);
    checkCount(names.length);
  }
  return names.sort();
}

function missing(error) {
  return error.name === 'NotFoundError' || error.code === 'ENOENT';
}

export async function readFolder(directory, names) {
  const requested = [...names];
  checkNames(requested);
  let total = 0;
  const entries = await parallelRead(requested, async name => {
    try {
      const handle = await directory.getFileHandle(name);
      const file = await handle.getFile();
      total = addSize(total, file.size);
      return [name, await readBytes(file, name)];
    } catch (error) {
      if (missing(error)) return null;
      throw error;
    }
  });
  return new Map(entries.filter(Boolean));
}

async function digest(data) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function verifyContent(handle, name, expected) {
  const file = await handle.getFile();
  if (file.size !== expected.length || !equalBytes(await readBytes(file, name), expected)) throw conflict(name);
}

const empty = new Uint8Array();

async function openForWrite(directory, name, before) {
  let handle;
  try {
    handle = await directory.getFileHandle(name);
  } catch (error) {
    if (!missing(error)) throw error;
  }
  if (Boolean(handle) !== Boolean(before)) throw conflict(name);
  if (!handle) handle = await directory.getFileHandle(name, { create: true });
  await verifyContent(handle, name, before ?? empty);
  return handle;
}

async function replace(handle, name, before, data) {
  const stream = await handle.createWritable({ mode: 'exclusive' });
  try {
    await stream.write(data);
    await verifyContent(handle, name, before);
    await stream.close();
  } catch (error) {
    try {
      await stream.abort();
    } catch {}
    throw error;
  }
}

async function rollbackAndFail(directory, changes, failedName, cause) {
  const unresolved = [];
  for (const { name, before, data } of changes.reverse()) {
    try {
      const handle = await directory.getFileHandle(name);
      await verifyContent(handle, name, data);
      if (before) await replace(handle, name, data, before);
      else await directory.removeEntry(name);
    } catch (error) {
      if (before || !missing(error)) unresolved.push(name);
    }
  }
  if (unresolved.length) {
    throw failure('ROLLBACK_INCOMPLETE', '儲存失敗，以下檔案無法安全復原，請檢查「' + unresolved.join('」、「') + '」。', cause);
  }
  if (cause.code === 'FILE_CONFLICT') throw cause;
  if (missing(cause)) throw conflict(failedName);
  throw failure('WRITE_FAILED', '無法儲存「' + failedName + '」。' + cause.message, cause);
}

async function planSave(directory, files, expected) {
  const versions = new Map(expected);
  const entries = [...files].map(([name, data]) => ({ name, data: new Uint8Array(data) }));
  const previous = await readFolder(directory, entries.map(entry => entry.name));
  const unchanged = [];
  const pending = [];
  for (const { name, data } of entries) {
    const before = previous.get(name);
    if (before && equalBytes(before, data)) {
      unchanged.push(name);
      continue;
    }
    if (versions.has(name) !== Boolean(before)) throw conflict(name);
    pending.push({ name, before, data });
  }
  await parallelRead(pending, async ({ name, before }) => {
    if (before && await digest(before) !== versions.get(name)) throw conflict(name);
  });
  pending.sort((a, b) => Number(/\.dasm$/i.test(a.name)) - Number(/\.dasm$/i.test(b.name)));
  return { entries, pending, unchanged };
}

export async function writeFolder(directory, files, expected) {
  checkFiles(files);
  const { entries, pending, unchanged } = await planSave(directory, files, expected);
  const changes = [];
  for (const { name, before, data } of pending) {
    let handle;
    try {
      handle = await openForWrite(directory, name, before);
      await replace(handle, name, before ?? empty, data);
      changes.push({ name, before, data });
    } catch (cause) {
      if (handle && !before) changes.push({ name, data: empty });
      return rollbackAndFail(directory, changes, name, cause);
    }
  }
  for (const { name, data } of entries) {
    try {
      await verifyContent(await directory.getFileHandle(name), name, data);
    } catch (cause) {
      return rollbackAndFail(directory, changes, name, cause);
    }
  }
  return { written: changes.map(change => change.name), unchanged };
}
