import { studioSha256TextHex } from './studio-sha256.js';

const schema = 'datumleaf.local-exact/v1';
const maxEntries = 1024;
const maxBytes = 96 * 1024 * 1024;
const entryBytes = 8 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

async function digest(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2, '0')).join('');
}

function transact(mode, run) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('datumleaf-local-exact', 1);
    let expired = false, transaction;
    const timeout = setTimeout(() => {
      expired = true;
      reject(new Error('Local cache unavailable.'));
      try { transaction?.abort(); } catch {}
    }, 3000);
    request.onupgradeneeded = () => request.result.createObjectStore('definitions');
    request.onerror = request.onblocked = () => { clearTimeout(timeout); expired = true; reject(new Error('Local cache unavailable.')); };
    request.onsuccess = () => {
      const db = request.result;
      try {
        if (expired) return;
        transaction = db.transaction('definitions', mode);
        const result = run(transaction.objectStore('definitions'));
        transaction.oncomplete = () => { clearTimeout(timeout); resolve(result); };
        transaction.onabort = () => { clearTimeout(timeout); reject(transaction.error); };
      } catch (error) { clearTimeout(timeout); reject(error); transaction?.abort(); }
      finally { db.close(); }
    };
  });
}

function header(document) {
  return studioSha256TextHex(JSON.stringify([schema, globalThis.__FORMCAD_EXACT_KERNEL_SHA256__, document.schemaVersion,
    document.projectId, document.units, document.rootDocument, document.parameters, document.materials]));
}

export async function storeLocalExactDefinitions(document, definitions) {
  const payloads = new Map();
  let remaining = maxBytes;
  for (const [key, checkpoints] of definitions) {
    if (payloads.size === maxEntries) break;
    const text = JSON.stringify(checkpoints);
    if (text.length > Math.min(entryBytes, remaining)) continue;
    const bytes = encoder.encode(text);
    if (bytes.byteLength > Math.min(entryBytes, remaining)) continue;
    remaining -= bytes.byteLength;
    payloads.set(key, bytes);
  }
  if (!payloads.size) return null;
  const entries = [];
  for (const [key, bytes] of payloads) entries.push([key, bytes.byteLength, await digest(bytes)]);
  const manifest = JSON.stringify({ source: header(document), entries });
  await transact('readwrite', store => {
    store.clear();
    store.put(manifest, 'manifest');
    for (const [key, bytes] of payloads) store.put(bytes, key);
  });
  return studioSha256TextHex(manifest);
}

export async function loadLocalExactDefinitions(document, keys, receipt) {
  const loaded = new Map();
  try {
    const request = await transact('readonly', store => store.get('manifest'));
    const text = request.result;
    if (typeof text !== 'string' || text.length > maxEntries * 160 || studioSha256TextHex(text) !== receipt) return loaded;
    const { source, entries } = JSON.parse(text);
    if (source !== header(document) || entries.length > maxEntries) return loaded;
    const selected = entries.filter(([key]) => keys.has(key));
    if (!selected.length || selected.some(([, size]) => !Number.isInteger(size) || size < 1 || size > entryBytes)
        || selected.reduce((sum, [, size]) => sum + size, 0) > maxBytes) return loaded;
    const requests = await transact('readonly', store => selected.map(([key]) => store.get(key)));
    await Promise.all(requests.map(async (request, index) => {
      const [key, size, sha256] = selected[index];
      const bytes = request.result;
      if (!(bytes instanceof Uint8Array) || bytes.byteLength !== size || await digest(bytes) !== sha256) return;
      loaded.set(key, new Map(JSON.parse(decoder.decode(bytes))));
    }));
  } catch { return new Map(); }
  return loaded;
}
