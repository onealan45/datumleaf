function formcadOfflineKernel() {
  let assets;
  globalThis.__FORMCAD_KERNEL_MODULE__ = new Promise((resolve, reject) => {
    function receive(event) {
      if (event.data?.kind !== 'kernel-module') return;
      event.stopImmediatePropagation();
      self.removeEventListener('message', receive);
      assets = event.data;
      if (assets.error) reject(new Error(assets.error));
      else resolve(assets.module);
    }
    self.addEventListener('message', receive);
  });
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
      sourceUrl = URL.createObjectURL(assets.source);
    }
    let child;
    try {
      child = new Worker(sourceUrl);
      child.postMessage(assets);
    } catch (error) {
      try { child?.terminate(); }
      finally { releaseUnusedSource(); }
      throw error;
    }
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
}

export function wrapOfflineKernelSource(kernelSource) {
  if (typeof kernelSource !== 'string' || !kernelSource.trim()) throw new Error('Embedded kernel source is required.');
  const bootstrap = formcadOfflineKernel.toString();
  if (!bootstrap.endsWith('}')) throw new Error('Invalid offline kernel bootstrap.');
  return '(' + bootstrap.slice(0, -1) + '  ' + kernelSource + '\n})();\n';
}
