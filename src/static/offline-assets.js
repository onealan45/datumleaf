// Installed only by the offline packager. No resource loader or network fallback.
window.__FORMCAD_OFFLINE__ = true;
let kernelUrl = null;
function createKernelWorker() {
  if (!kernelUrl) {
    const source = document.getElementById('formcad-kernel-source');
    if (!source || !source.textContent) throw new Error('Embedded CAD kernel is missing.');
    kernelUrl = URL.createObjectURL(new Blob([source.textContent], { type: 'text/javascript' }));
    source.textContent = '';
  }
  return new Worker(kernelUrl);
}
Object.defineProperty(window, '__FORMCAD_ASSETS__', {
  value: Object.freeze({ createKernelWorker }),
  writable: false,
  configurable: false,
});
// The document owns this URL. Keeping it alive also supports worker recovery and BFCache.
