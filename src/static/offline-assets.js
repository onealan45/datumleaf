window.__FORMCAD_OFFLINE__ = true;
let kernelSource = null;
let kernelModule = null;
async function compileKernel() {
  const wasm = document.getElementById('formcad-kernel-wasm');
  if (!wasm?.textContent) throw new Error('Embedded CAD WebAssembly is missing.');
  const encoded = wasm.textContent;
  const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(encoded)
    : Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
  const module = await WebAssembly.compile(bytes);
  wasm.textContent = '';
  return module;
}
function createKernelWorker() {
  if (!kernelSource) {
    const source = document.getElementById('formcad-kernel-source');
    if (!source || !source.textContent) throw new Error('Embedded CAD kernel is missing.');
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
Object.defineProperty(window, '__FORMCAD_ASSETS__', {
  value: Object.freeze({ createKernelWorker }),
  writable: false,
  configurable: false,
});
