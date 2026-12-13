import assert from 'node:assert/strict';
import test from 'node:test';
import { watchKernelRequest } from '../src/static/studio-kernel-request.js';

const request = { requestId: 7, projectId: 'project-a', revision: 3 };
const receipt = (sequence, changes = {}) => ({
  ...request, kind: 'kernel-progress', sequence, phase: 'definitions', completed: sequence, total: 100, ...changes,
});
function setup() {
  let now = 0;
  let seq = 0;
  const jobs = new Map();
  const failures = [];
  const progress = [];
  const timers = {
    setTimeout(fn, ms) { const id = ++seq; jobs.set(id, { fn, due: now + ms }); return id; },
    clearTimeout(id) { jobs.delete(id); },
  };
  const advance = (ms) => {
    const target = now + ms;
    for (;;) {
      const next = [...jobs].filter(([, job]) => job.due <= target).sort((a, b) => a[1].due - b[1].due)[0];
      if (!next) break;
      now = next[1].due;
      jobs.delete(next[0]);
      next[1].fn();
    }
    now = target;
  };
  const watch = watchKernelRequest(request, (error) => failures.push(error), {
    timers, idleMs: 90, totalMs: 250, onProgress: (message) => progress.push(message),
  });
  return { watch, failures, progress, advance, jobs };
}

test('actual progress extends only the inactivity deadline', () => {
  const state = setup();
  state.advance(80);
  assert.equal(state.watch.progress(receipt(1)), true);
  state.advance(80);
  assert.equal(state.failures.length, 0);
  state.advance(10);
  assert.equal(state.failures[0].code, 'KERNEL_IDLE_TIMEOUT');
  assert.equal(state.jobs.size, 0);
});

test('completed projection groups remain valid across successive drawing views', () => {
  const state = setup();
  state.advance(80);
  assert.equal(state.watch.progress(receipt(1, { phase: 'projection-groups', completed: 134, total: 134 })), true);
  state.advance(80);
  assert.equal(state.watch.progress(receipt(2, { phase: 'views', completed: 1, total: 4 })), true);
  assert.equal(state.watch.progress(receipt(3, { phase: 'projection-groups', completed: 1, total: 3007 })), true);
  state.advance(80);
  assert.equal(state.failures.length, 0);
  assert.equal(state.progress.length, 3);
  state.watch.finish();
});

test('continuous progress cannot extend the fixed total deadline', () => {
  const state = setup();
  for (let sequence = 1; sequence <= 3; sequence++) {
    state.advance(80);
    assert.equal(state.watch.progress(receipt(sequence)), true);
  }
  state.advance(10);
  assert.equal(state.failures[0].code, 'KERNEL_TOTAL_TIMEOUT');
  state.advance(1000);
  assert.equal(state.failures.length, 1);
});

for (const [label, changes] of Object.entries({
  'different request': { requestId: 8 },
  'different project': { projectId: 'project-b' },
  'different revision': { revision: 4 },
  'wrong message kind': { kind: 'rebuild-result' },
  'fractional sequence': { sequence: 1.5 },
  'nonpositive sequence': { sequence: 0 },
  'unknown phase': { phase: 'pretend-success' },
  'negative completion': { completed: -1 },
  'completion beyond total': { completed: 101 },
  'nonfinite total': { total: Infinity },
})) {
  test(`${label} cannot keep a stuck operation alive`, () => {
    const state = setup();
    state.advance(80);
    assert.equal(state.watch.progress(receipt(1, changes)), false);
    state.advance(10);
    assert.equal(state.failures[0].code, 'KERNEL_IDLE_TIMEOUT');
    assert.equal(state.progress.length, 0);
  });
}

test('duplicate and out-of-order progress cannot keep an operation alive', () => {
  const state = setup();
  state.watch.progress(receipt(2));
  state.advance(80);
  assert.equal(state.watch.progress(receipt(2)), false);
  assert.equal(state.watch.progress(receipt(1)), false);
  state.advance(10);
  assert.equal(state.failures[0].code, 'KERNEL_IDLE_TIMEOUT');
});

test('settlement or cancellation removes both timers and rejects late progress', () => {
  const state = setup();
  state.watch.progress(receipt(1));
  assert.equal(state.watch.finish(), true);
  assert.equal(state.watch.finish(), false);
  assert.equal(state.watch.progress(receipt(2)), false);
  state.advance(1000);
  assert.equal(state.failures.length, 0);
  assert.equal(state.jobs.size, 0);
});
