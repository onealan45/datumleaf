import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { resolveObjectURL } from 'node:buffer';
import { wrapOfflineKernelSource } from './offline-kernel-bootstrap.mjs';

const kernel = 'globalThis.kernelRuns = (globalThis.kernelRuns || 0) + 1; globalThis.literal = "$&";';
function harness(t) {
  const created = [], revoked = [], workers = [];
  let throwNext = false, terminateHook = null;
  class ControlledWorker extends EventTarget {
    constructor(url, options) {
      super();
      if (throwNext) { throwNext = false; throw new Error('constructor failed'); }
      this.url = url; this.options = options; this.terminations = 0; workers.push(this);
    }
    terminate() { this.terminations++; terminateHook?.(this); }
  }
  const context = { Blob, Worker: ControlledWorker, URL: {
    createObjectURL(blob) { const url = URL.createObjectURL(blob); created.push(url); return url; },
    revokeObjectURL(url) { revoked.push(url); URL.revokeObjectURL(url); },
  } };
  t.after(() => created.forEach(url => URL.revokeObjectURL(url)));
  runInNewContext(wrapOfflineKernelSource(kernel), context);
  return { context, created, revoked, workers, create: () => context.__FORMCAD_CREATE_DEFINITION_WORKER__(),
    failConstructor: () => { throwNext = true; }, setTerminateHook: hook => { terminateHook = hook; } };
}

test('bootstrap retains one executable kernel copy and allocates child source only when needed', async t => {
  const h = harness(t);
  assert.equal(h.context.kernelRuns, 1); assert.equal(h.context.literal, '$&');
  assert.equal(h.created.length, 0);
  const worker = h.create();
  assert.equal(worker.options, undefined, 'The bundled child must use classic worker loading.');
  const source = await resolveObjectURL(worker.url).text();
  assert.equal(source.split(kernel).length - 1, 1);
  const childContext = { ...h.context, kernelRuns: 0 };
  runInNewContext(source, childContext);
  assert.equal(childContext.kernelRuns, 1); assert.equal(childContext.literal, '$&');
  assert.equal(h.created.length, 1, 'A leaf definition worker must not eagerly create its own nested source.');
  worker.terminate();
});

test('live children share one actual Blob URL, last termination revokes it and the next pool gets a new URL', t => {
  const h = harness(t), children = Array.from({ length: 4 }, () => h.create());
  const url = children[0].url;
  assert(children.every(child => child.url === url)); assert.equal(h.created.length, 1);
  for (const child of children.slice(0, 3)) { child.terminate(); assert(resolveObjectURL(url)); }
  children[3].terminate(); assert.equal(resolveObjectURL(url), undefined); assert.deepEqual(h.revoked, [url]);
  const next = h.create(); assert.notEqual(next.url, url); assert(resolveObjectURL(next.url));
  children.forEach(child => child.terminate()); assert(resolveObjectURL(next.url));
  next.terminate(); assert.equal(resolveObjectURL(next.url), undefined);
});

test('constructor failure releases an unused URL but preserves a source still owned by another child', t => {
  const h = harness(t);
  h.failConstructor(); assert.throws(h.create, /constructor failed/);
  assert.equal(resolveObjectURL(h.created[0]), undefined); assert.equal(h.revoked.length, 1);
  const live = h.create(); h.failConstructor(); assert.throws(h.create, /constructor failed/);
  assert(resolveObjectURL(live.url)); assert.equal(h.created.length, 2); assert.equal(h.revoked.length, 1);
  live.terminate(); assert.equal(resolveObjectURL(live.url), undefined);
});

test('worker error and repeated termination release a child exactly once', t => {
  const h = harness(t), left = h.create(), right = h.create();
  left.dispatchEvent(new Event('error')); left.terminate(); left.dispatchEvent(new Event('error'));
  assert.equal(left.terminations, 1); assert(resolveObjectURL(right.url));
  right.dispatchEvent(new Event('error')); right.terminate();
  assert.equal(right.terminations, 1); assert.equal(resolveObjectURL(right.url), undefined);
  assert.deepEqual(h.revoked, [right.url]);
});

test('reentrant or throwing termination cannot underflow ownership or retain the source', t => {
  const h = harness(t), reentrant = h.create();
  h.setTerminateHook(worker => worker.terminate()); reentrant.terminate();
  assert.equal(reentrant.terminations, 1); assert.equal(resolveObjectURL(reentrant.url), undefined);
  const throwing = h.create(); h.setTerminateHook(() => { throw new Error('termination failed'); });
  assert.throws(() => throwing.terminate(), /termination failed/); throwing.terminate();
  assert.equal(throwing.terminations, 1); assert.equal(resolveObjectURL(throwing.url), undefined);
  const failedWorker = h.create(); failedWorker.dispatchEvent(new Event('error'));
  assert.equal(resolveObjectURL(failedWorker.url), undefined); assert.equal(failedWorker.terminations, 1);
});
