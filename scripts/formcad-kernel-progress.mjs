import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { resolve } from 'node:path';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { createRepresentativeScaleProject } from '../tests/fixtures/representative-scale.mjs';
import { watchKernelRequest } from '../src/static/studio-kernel-request.js';

const staticDir = resolve(process.env.PARTMODE_STATIC_DIR || 'src/static');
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
function verifyInspection(result) {
  assert.equal(result.kind, 'inspection-result');
  assert.deepEqual(result.errors, []);
  assert.equal(result.inspection.bodyCount, 10);
  assert.equal(result.inspection.aggregate.valid, true);
  const totalVolume = [...expected.values()].reduce((sum, volume) => sum + volume * 2, 0);
  assert(Math.abs(result.inspection.aggregate.volumeMm3 - totalVolume) < 1e-5);
  assert.deepEqual(result.inspection.pairs, [], 'The separated exact equipment bodies must not interfere.');
  return result.inspection;
}
async function rawRequest(reportProgress, kind = 'rebuild') {
  const worker = new Worker(resolve('.build/src/headless/kernel-thread.js'), { workerData: { staticDir } });
  const request = { kind, mode: 'interference', requestId: 'progress-protocol', projectId: project.projectId, revision: 1, document: project, reportProgress };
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
    return { geometry: kind === 'inspect-v5' ? verifyInspection(result) : verifyGeometry(result), progress };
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
const hosted = await createHeadlessKernel({ staticDir });
const hostedProgress = [];
try {
  await hosted.waitForKernel();
  const result = await hosted.request({ kind: 'rebuild', requestId: 'hosted-progress', projectId: project.projectId, revision: 1, document: project, reportProgress: true }, 120000, message => {
    assert.equal(message.kind, 'kernel-progress');
    assert.equal(message.requestId, 'hosted-progress');
    assert.equal(message.projectId, project.projectId);
    assert.equal(message.revision, 1);
    assert(message.sequence > (hostedProgress.at(-1)?.sequence || 0));
    hostedProgress.push(message);
  });
  assert(hostedProgress.length > 1, 'The headless host must forward native progress to the request listener');
  assert.deepEqual(verifyGeometry(result), plain.geometry, 'The headless host must await the terminal result instead of settling on progress.');
} finally { await hosted.dispose(); }
const plainInspection = await rawRequest(false, 'inspect-v5');
const subscribedInspection = await rawRequest(true, 'inspect-v5');
assert.deepEqual(plainInspection.progress, []);
assert.deepEqual(subscribedInspection.geometry, plainInspection.geometry, 'Inspection progress must not change exact physical or interference results.');
for (const phase of ['inspection', 'interference']) {
  assert(subscribedInspection.progress.some((entry) => entry.phase === phase && entry.completed === 10 && entry.total === 10), phase + ' must report actual completed work.');
}
console.log(JSON.stringify({ ok: true, checks: ['terminal-only compatibility', 'request-bound native progress', 'exact geometry unchanged', 'headless terminal settlement', 'headless request progress listener', 'inspection and interference progress'], checkpointCount: subscribed.progress.length, hostedCheckpointCount: hostedProgress.length, phases: [...new Set(subscribed.progress.map((entry) => entry.phase))], inspectionPhases: [...new Set(subscribedInspection.progress.map((entry) => entry.phase))], bodyCount: 10 }));
