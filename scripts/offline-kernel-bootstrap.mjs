// The file:// document and its Blob worker have distinct opaque origins in
// Chromium. Nested workers therefore need a Blob URL created by their parent.
// Keep one kernel copy in the HTML; stringify this already-running function
// only when a definition pool actually needs a parent-owned source URL.
function formcadOfflineKernel() {
  let sourceUrl = null;
  let references = 0;
  const releaseUnusedSource = () => {
    if (references === 0 && sourceUrl) {
      URL.revokeObjectURL(sourceUrl);
      sourceUrl = null;
    }
  };
  globalThis.__FORMCAD_CREATE_DEFINITION_WORKER__ = () => {
    if (!sourceUrl) {
      sourceUrl = URL.createObjectURL(new Blob(['(' + formcadOfflineKernel.toString() + ')();'], { type: 'text/javascript' }));
    }
    let child;
    try { child = new Worker(sourceUrl); }
    catch (error) { releaseUnusedSource(); throw error; }
    references++;
    const terminate = child.terminate.bind(child);
    let terminated = false;
    child.terminate = () => {
      if (terminated) return;
      terminated = true;
      try { return terminate(); }
      finally { references--; releaseUnusedSource(); }
    };
    child.addEventListener('error', () => {
      try { child.terminate(); } catch {}
    }, { once: true });
    return child;
  };
  /* FORMCAD_EMBEDDED_KERNEL */
}

export function wrapOfflineKernelSource(kernelSource) {
  if (typeof kernelSource !== 'string' || !kernelSource.trim()) throw new Error('Embedded kernel source is required.');
  const marker = '/* FORMCAD_EMBEDDED_KERNEL */';
  const bootstrap = formcadOfflineKernel.toString();
  if (!bootstrap.includes(marker)) throw new Error('Offline kernel bootstrap marker is missing.');
  return '(' + bootstrap.replace(marker, () => kernelSource) + ')();\n';
}
