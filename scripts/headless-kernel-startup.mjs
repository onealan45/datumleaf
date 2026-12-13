import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { createRepresentativeScaleProject } from '../tests/fixtures/representative-scale.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, process.argv[2] || 'reports/headless-kernel-startup/report.json');
const fixture = createRepresentativeScaleProject(5, 5), pending = new Map();
const report = { schema: 'datumleaf.headless-kernel-startup/v1', ok: false, node: process.version,
  method: 'Send two independent memory queries and a real exact rebuild immediately after creating the production Node worker, before its ready signal.',
  sourceSha256: createHash('sha256').update(await readFile(resolve(root, 'src/headless/kernel-thread.ts'))).digest('hex'), checks: {} };
const worker = new Worker(new URL('../.build/src/headless/kernel-thread.js', import.meta.url), {
  workerData: { staticDir: resolve(root, 'src/static') }, execArgv: [],
});
let readySeen = false;
worker.on('message', message => {
  if (message.kind === 'kernel-status' && message.status === 'ready') readySeen = true;
  const request = pending.get(message.requestId);
  if (!request || message.kind === 'kernel-progress') return;
  pending.delete(message.requestId); clearTimeout(request.timer);
  if (message.kind === 'kernel-error') request.reject(new Error(message.message));
  else request.resolve(message);
});
worker.on('error', error => { for (const request of pending.values()) { clearTimeout(request.timer); request.reject(error); } pending.clear(); });
function request(kind, requestId, extra = {}) {
  assert.equal(readySeen, false, 'This control must exercise messages sent before readiness.');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(requestId); reject(new Error('Startup request was not delivered: ' + requestId)); }, 30000);
    pending.set(requestId, { resolve, reject, timer });
    worker.postMessage({ kind, requestId, projectId: fixture.project.projectId, revision: 1, ...extra });
  });
}
try {
  const [first, second, rebuilt] = await Promise.all([
    request('memory-stats', 'startup-first'), request('memory-stats', 'startup-second'),
    request('rebuild', 'startup-exact', { document: fixture.project, includeExactBrep: true }),
  ]);
  assert.equal(first.kind, 'memory-stats-result'); assert.equal(second.kind, 'memory-stats-result');
  assert.equal(rebuilt.kind, 'rebuild-result'); assert.deepEqual(rebuilt.errors, []); assert.equal(rebuilt.bodies.length, 5);
  const expected = new Map(fixture.manifest.definitions.map(entry => [entry.partId, entry.expectedVolumeMm3]));
  for (const body of rebuilt.bodies) {
    const volume = expected.get(body.occurrenceInstance?.definition?.partId);
    assert(Number.isFinite(volume)); assert(body.geometry?.valid && body.geometry.brepValid && body.geometry.solidCount === 1);
    assert(!body.error && !body.lastValid && typeof body.exactBrep === 'string' && body.exactBrep.length > 100);
    assert(Math.abs(body.geometry.volume - volume) <= Math.max(1e-5, volume * 1e-8));
    assert.deepEqual(body.mesh?.topologyDiagnostics, []);
  }
  report.checks = { immediateMemoryRequests: 2, immediateExactBodies: 5, analyticVolumeChecks: 5,
    readyEventuallyObserved: readySeen, noStartupMessageLoss: true };
  report.ok = true;
} catch (error) { report.failure = String(error.stack || error); process.exitCode = 1; }
finally {
  for (const request of pending.values()) clearTimeout(request.timer);
  await worker.terminate(); await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
}
