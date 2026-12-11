// A progress receipt proves a completed kernel checkpoint, never exact success.
// The idle deadline may move; the total deadline is fixed for this request.
export const KERNEL_IDLE_TIMEOUT_MS = 90_000;
export const KERNEL_TOTAL_TIMEOUT_MS = 900_000;

const phases = new Set(['preparing', 'features', 'definitions', 'placements', 'meshes', 'views', 'projection-groups', 'inspection', 'interference', 'export']);

export function watchKernelRequest(request, onTimeout, options = {}) {
  const timers = options.timers || globalThis;
  const idleMs = options.idleMs ?? KERNEL_IDLE_TIMEOUT_MS;
  const totalMs = options.totalMs ?? KERNEL_TOTAL_TIMEOUT_MS;
  let active = true;
  let lastSequence = 0;
  let idleTimer;
  let totalTimer;
  const finish = () => {
    if (!active) return false;
    active = false;
    timers.clearTimeout(idleTimer);
    timers.clearTimeout(totalTimer);
    return true;
  };
  const expire = (reason) => {
    if (!finish()) return;
    const error = new Error(reason === 'idle'
      ? 'The exact model made no reported progress for 90 seconds. The operation stopped; your document is preserved.'
      : 'The exact-model operation exceeded its 15-minute limit. The operation stopped; your document is preserved.');
    error.code = reason === 'idle' ? 'KERNEL_IDLE_TIMEOUT' : 'KERNEL_TOTAL_TIMEOUT';
    onTimeout(error);
  };
  const armIdle = () => {
    timers.clearTimeout(idleTimer);
    idleTimer = timers.setTimeout(() => expire('idle'), idleMs);
  };
  armIdle();
  totalTimer = timers.setTimeout(() => expire('total'), totalMs);
  return {
    finish,
    progress(message) {
      if (!active || message?.kind !== 'kernel-progress'
        || message.requestId !== request.requestId || message.projectId !== request.projectId
        || message.revision !== request.revision || !Number.isSafeInteger(message.sequence)
        || message.sequence <= lastSequence || !phases.has(message.phase)
        || !Number.isSafeInteger(message.completed) || !Number.isSafeInteger(message.total)
        || message.total < 1 || message.completed < 0 || message.completed > message.total) return false;
      lastSequence = message.sequence;
      armIdle();
      options.onProgress?.(message);
      return true;
    },
  };
}
