import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { resolve } from 'node:path';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { createRepresentativeScaleProject } from '../tests/fixtures/representative-scale.mjs';
import { watchKernelRequest } from '../src/static/studio-kernel-request.js';

const { project, manifest } = createRepresentativeScaleProject(5, 10);
const expected = new Map(manifest.definitions.map((entry) => [entry.partId, entry.expectedVolumeMm3]));
function verifyGeometry(result) {
  assert.equal(result.kind, 'rebuild-result');
  assert.deepEqual(result.errors, []);
  assert.equal(result.bodies.length, 10);
  for (const body of result.bodies) {
    assert.equal(body.geometry.valid, true);
    assert.equal(body.geometry.brepValid, true);
    assert.equal(body.geometry.solidCount, 1);
    assert(Math.abs(body.geometry.volume - expected.get(body.occurrenceInstance.definition.partId)) < 1e-5);
  }
  return result.bodies.map((body) => ({ bodyId: body.bodyId, geometry: body.geometry }));
}
async function rawRequest(reportProgress) {
  const worker = new Worker(resolve('.build/src/headless/kernel-thread.js'), { workerData: { staticDir: resolve('src/static') } });
  const request = { kind: 'rebuild', requestId: 'progress-protocol', projectId: project.projectId, revision: 1, document: project, reportProgress };
  const progress = [];
  let watch;
  try {
    const result = await new Promise((resolveResult, reject) => {
      watch = watchKernelRequest(request, reject, { onProgress: (message) => progress.push(message) });
      worker.on('error', reject);
      worker.on('message', (message) => {
        if (message.kind === 'kernel-status') {
          if (message.status === 'ready') worker.postMessage(request);
          if (message.status === 'failed') reject(new Error(message.message));
          return;
        }
        if (message.requestId !== request.requestId) return;
        if (message.kind === 'kernel-progress') {
          try { assert.equal(watch.progress(message), true, 'Every actual worker receipt must have valid request identity and monotonic sequence.'); }
          catch (error) { reject(error); }
          return;
        }
        if (message.kind === 'kernel-error') reject(new Error(message.message));
        else resolveResult(message);
      });
    });
    return { geometry: verifyGeometry(result), progress };
  } finally {
    watch?.finish();
    await worker.terminate();
  }
}

const plain = await rawRequest(false);
assert.deepEqual(plain.progress, [], 'Unsubscribed worker clients retain the existing terminal-only protocol.');
const subscribed = await rawRequest(true);
assert(subscribed.progress.length > 1, 'Real native work must emit a start and subsequent completed checkpoints.');
assert(subscribed.progress.some((entry) => entry.phase !== 'preparing'));
assert.deepEqual(subscribed.geometry, plain.geometry, 'Progress must not alter exact geometry.');
const hosted = await createHeadlessKernel({ staticDir: resolve('src/static') });
try {
  await hosted.waitForKernel();
  const result = await hosted.request({ kind: 'rebuild', requestId: 'hosted-progress', projectId: project.projectId, revision: 1, document: project, reportProgress: true });
  assert.deepEqual(verifyGeometry(result), plain.geometry, 'The headless host must await the terminal result instead of settling on progress.');
} finally { await hosted.dispose(); }
console.log(JSON.stringify({ ok: true, checks: ['terminal-only compatibility', 'request-bound native progress', 'exact geometry unchanged', 'headless terminal settlement'], checkpointCount: subscribed.progress.length, phases: [...new Set(subscribed.progress.map((entry) => entry.phase))], bodyCount: 10 }));
