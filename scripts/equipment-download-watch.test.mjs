import assert from 'node:assert/strict';
import { test } from 'node:test';
import { watchEquipmentDownload } from './equipment-download-watch.mjs';
const request = { kind: 'drawing-v5', requestId: 4, projectId: 'equipment', revision: 7 };
const progress = sequence => ({ ...request, kind: 'kernel-progress', sequence, phase: 'views', completed: sequence, total: 100 });
const terminal = { ...request, kind: 'drawing-result', errors: [] };
function fixture() {
  let now = 0, sequence = 0;
  const jobs = new Map(), failures = [];
  const timers = { setTimeout(fn, delay) { const id = ++sequence; jobs.set(id, { fn, at: now + delay }); return id; }, clearTimeout(id) { jobs.delete(id); } };
  const watch = watchEquipmentDownload(error => failures.push(error), { timers, now: () => now, idleMs: 90, totalMs: 250 });
  const advance = duration => {
    const target = now + duration;
    for (;;) {
      const next = [...jobs].filter(([, job]) => job.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      now = next[1].at; jobs.delete(next[0]); next[1].fn();
    }
    now = target;
  };
  return { watch, advance, failures, jobs };
}
test('a request with real progress can outlive the old fixed download wait', () => {
  const f = fixture(); f.watch.observe({ request });
  for (let index = 1; index <= 3; index++) { f.advance(70); f.watch.observe({ request, progress: progress(index) }); }
  assert.equal(f.failures.length, 0); assert.equal(f.watch.summary().acceptedProgress, 3);
  f.watch.finish(); assert.equal(f.jobs.size, 0);
});
test('even continuous valid progress cannot move the total deadline', () => {
  const f = fixture(); f.watch.observe({ request });
  for (let index = 1; index <= 3; index++) { f.advance(70); f.watch.observe({ request, progress: progress(index) }); }
  f.advance(40); assert.equal(f.failures.length, 1); assert.match(f.failures[0].code, /TOTAL_TIMEOUT/);
});
test('duplicate or unrelated progress cannot keep a stalled download alive', () => {
  const f = fixture(); f.watch.observe({ request, progress: progress(1) }); f.advance(80);
  f.watch.observe({ request, progress: progress(1) });
  f.watch.observe({ request, progress: { ...progress(2), projectId: 'other' } });
  f.advance(10); assert.equal(f.failures.length, 1); assert.match(f.failures[0].code, /IDLE_TIMEOUT/);
});
test('native errors and explicit output refusals stop immediately', () => {
  for (const observation of [{ request, terminal: { ...terminal, errors: [{ message: 'BRep invalid' }] } },
    { request, terminal: { ...request, kind: 'kernel-error', message: 'Native failure' } },
    { request, uiError: 'Requested drawing scale does not fit.' }, { loadFailure: 'Kernel did not load.' }]) {
    const f = fixture(); f.watch.observe(observation);
    assert.equal(f.failures.length, 1); assert.equal(f.jobs.size, 0);
  }
});
test('a terminal checkpoint allows bounded serialization but repeated polling cannot extend it', () => {
  const f = fixture(); f.watch.observe({ request, progress: progress(1) }); f.advance(70);
  f.watch.observe({ request, terminal }); f.advance(80); assert.equal(f.failures.length, 0);
  f.watch.observe({ request, terminal }); f.advance(10);
  assert.equal(f.failures[0].code, 'DOWNLOAD_IDLE_TIMEOUT');
});
test('no worker request and a switched request both fail closed', () => {
  const absent = fixture(); absent.advance(90); assert.equal(absent.failures[0].code, 'DOWNLOAD_IDLE_TIMEOUT');
  const changed = fixture(); changed.watch.observe({ request }); changed.watch.observe({ request: { ...request, requestId: 99 } });
  assert.equal(changed.failures[0].code, 'DRAWING_REQUEST_CHANGED');
});
