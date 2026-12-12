import { watchKernelRequest, KERNEL_IDLE_TIMEOUT_MS, KERNEL_TOTAL_TIMEOUT_MS } from '../src/static/studio-kernel-request.js';

// Watches observed application work. It never generates progress or a result.
export function watchEquipmentDownload(onFailure, options = {}) {
  const timers = options.timers || globalThis, now = options.now || (() => performance.now());
  const idleMs = options.idleMs ?? KERNEL_IDLE_TIMEOUT_MS, totalMs = options.totalMs ?? KERNEL_TOTAL_TIMEOUT_MS;
  const started = now();
  let active = true, nativeWatch, request, terminal, acceptedProgress = 0, lastProgress;
  let idleTimer, totalTimer;
  const same = message => request && message?.requestId === request.requestId
    && message.projectId === request.projectId && message.revision === request.revision;
  const finish = () => {
    if (!active) return false;
    active = false; nativeWatch?.finish();
    timers.clearTimeout(idleTimer); timers.clearTimeout(totalTimer);
    return true;
  };
  const fail = (message, code) => {
    if (!finish()) return;
    const error = message instanceof Error ? message : new Error(message);
    if (code) error.code = code;
    onFailure(error);
  };
  const armIdle = () => {
    timers.clearTimeout(idleTimer);
    idleTimer = timers.setTimeout(() => fail('The drawing download made no observable progress within its inactivity deadline.', 'DOWNLOAD_IDLE_TIMEOUT'), idleMs);
  };
  armIdle();
  totalTimer = timers.setTimeout(() => fail('The drawing download exceeded its fixed total deadline.', 'DOWNLOAD_TOTAL_TIMEOUT'), totalMs);
  return {
    finish,
    summary: () => ({ idleMs, totalMs, elapsedMs: now() - started, request, acceptedProgress, lastProgress, terminal }),
    observe(observation) {
      if (!active) return;
      if (observation?.uiError || observation?.loadFailure) {
        fail(String(observation.uiError || observation.loadFailure), 'DRAWING_OUTPUT_REJECTED'); return;
      }
      const seen = observation?.request;
      if (seen && !request) {
        if (seen.kind !== 'drawing-v5' || seen.requestId == null || typeof seen.projectId !== 'string'
          || !Number.isSafeInteger(seen.revision)) {
          fail('Malformed drawing request observation.', 'DRAWING_REQUEST_INVALID'); return;
        }
        request = { ...seen };
        timers.clearTimeout(idleTimer);
        nativeWatch = watchKernelRequest(request, fail, { timers, idleMs,
          totalMs: Math.max(1, totalMs - (now() - started)),
          onProgress: message => { acceptedProgress++; lastProgress = { ...message }; },
        });
      } else if (seen && !same(seen)) {
        fail('The visible download switched to a different model request.', 'DRAWING_REQUEST_CHANGED'); return;
      }
      if (observation?.progress && !terminal) nativeWatch?.progress(observation.progress);
      const result = observation?.terminal;
      if (result && same(result) && !terminal) {
        if (result.kind === 'kernel-error' || result.errors?.length) {
          fail(result.message || result.errors?.[0]?.message || 'The actual native drawing failed.', result.code || 'DRAWING_NATIVE_FAILED'); return;
        }
        if (result.kind !== 'drawing-result' || !Array.isArray(result.errors)) {
          fail('The drawing download received an invalid terminal response.', 'DRAWING_TERMINAL_INVALID'); return;
        }
        terminal = { kind: result.kind, requestId: result.requestId, projectId: result.projectId, revision: result.revision };
        nativeWatch.finish();
        armIdle(); // A real terminal checkpoint starts the bounded writer phase.
      }
    },
  };
}
