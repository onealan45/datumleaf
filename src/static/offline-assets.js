window.__FORMCAD_OFFLINE__ = true;
window.addEventListener('contextmenu', event => event.preventDefault(), { capture: true });
let kernelSource = null;
let kernelModule = null;
let packedWasm = null;

function decodeBase64(element) {
  const encoded = element.textContent;
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(encoded);
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function verifiedAsset(id) {
  const element = document.getElementById(id);
  const bytes = decodeBase64(element);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  if (hash !== element.dataset.sha256) throw new Error('離線檔案驗證失敗。');
  element.textContent = '';
  return bytes;
}

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

async function compileKernel() {
  const wasm = document.getElementById('formcad-kernel-wasm');
  if (!packedWasm && !wasm?.textContent) throw new Error('離線檔案缺少幾何核心，請重新取得完整檔案。');
  const bytes = packedWasm ? await inflate(packedWasm) : decodeBase64(wasm);
  const module = await WebAssembly.compile(bytes);
  packedWasm = null;
  wasm.textContent = '';
  return module;
}
function createKernelWorker() {
  if (!kernelSource) {
    const source = document.getElementById('formcad-kernel-source');
    if (!source || !source.textContent) throw new Error('離線檔案缺少幾何核心，請重新取得完整檔案。');
    kernelSource = new Blob([source.textContent], { type: 'text/javascript' });
    source.textContent = '';
  }
  const url = URL.createObjectURL(kernelSource);
  let worker;
  try { worker = new Worker(url); }
  finally { URL.revokeObjectURL(url); }
  kernelModule ??= compileKernel().catch(error => {
    kernelModule = null;
    throw error;
  });
  kernelModule.then(module => worker.postMessage({ kind: 'kernel-module', module, source: kernelSource }))
    .catch(error => worker.postMessage({ kind: 'kernel-module', error: String(error?.message || error) }));
  return worker;
}

function installAssets() {
  Object.defineProperty(window, '__FORMCAD_ASSETS__', {
    value: Object.freeze({ createKernelWorker }),
    writable: false,
    configurable: false,
  });
}

function startupError(message) {
  const alert = document.createElement('p');
  alert.setAttribute('role', 'alert');
  alert.lang = 'zh-Hant';
  alert.style.cssText = 'margin:2rem;padding:1rem;color:#202122;background:#fff';
  alert.textContent = message;
  document.body.replaceChildren(alert);
  document.body.inert = false;
}

async function startStudio(entry) {
  if (typeof DecompressionStream !== 'function' || !globalThis.crypto?.subtle) {
    startupError('此瀏覽器無法解壓縮或驗證離線檔案，請使用最新版 Chrome 或 Edge 開啟。');
    return;
  }
  try {
    const [main, wasm, worker] = await Promise.all([
      verifiedAsset(entry).then(inflate),
      verifiedAsset('formcad-kernel-wasm'),
      verifiedAsset('formcad-kernel-source').then(inflate),
    ]);
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const source = document.getElementById('formcad-kernel-source');
    source.type = 'text/plain';
    source.textContent = decoder.decode(worker);
    const script = document.createElement('script');
    script.textContent = decoder.decode(main);
    packedWasm = wasm;
    installAssets();
    document.body.inert = false;
    document.body.append(script);
    script.remove();
  } catch {
    startupError('Datumleaf 離線檔案不完整或已損毀，請重新取得完整檔案。');
  }
}

const entry = document.currentScript?.dataset.entry;
if (entry) document.addEventListener('DOMContentLoaded', () => startStudio(entry), { once: true });
else installAssets();
