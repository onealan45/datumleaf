import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { resolveObjectURL } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { wrapOfflineKernelSource } from './offline-kernel-bootstrap.mjs';

const kernel = 'globalThis.kernelRuns = (globalThis.kernelRuns || 0) + 1; globalThis.literal = "$&";';
const wasm = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0, 5, 3, 1, 0, 1, 7, 10, 1, 6, 109, 101, 109, 111, 114, 121, 2, 0);
const source = new Blob([wrapOfflineKernelSource(kernel)], { type: 'text/javascript' });
const module = new WebAssembly.Module(wasm);
function harness(t) {
  const created = [], revoked = [], workers = [];
  let throwNext = false, throwMessage = false, terminateHook = null;
  class ControlledWorker extends EventTarget {
    constructor(url, options) {
      super();
      if (throwNext) { throwNext = false; throw new Error('constructor failed'); }
      this.url = url; this.options = options; this.terminations = 0; workers.push(this);
    }
    postMessage(data) {
      if (throwMessage) { throwMessage = false; throw new DOMException('Module transfer failed', 'DataCloneError'); }
      this.assets = structuredClone(data);
      this.dispatchEvent(new Event('assets'));
    }
    terminate() { this.terminations++; terminateHook?.(this); }
  }
  const context = { self: new EventTarget(), Blob, Worker: ControlledWorker, URL: {
    createObjectURL(blob) { const url = URL.createObjectURL(blob); created.push(url); return url; },
    revokeObjectURL(url) { revoked.push(url); URL.revokeObjectURL(url); },
  } };
  t.after(() => created.forEach(url => URL.revokeObjectURL(url)));
  runInNewContext(wrapOfflineKernelSource(kernel), context);
  context.self.dispatchEvent(new MessageEvent('message', { data: { kind: 'kernel-module', source, module } }));
  return { context, created, revoked, workers, create: () => context.__FORMCAD_CREATE_DEFINITION_WORKER__(),
    failConstructor: () => { throwNext = true; }, failMessage: () => { throwMessage = true; },
    setTerminateHook: hook => { terminateHook = hook; } };
}

test('bootstrap retains one executable kernel copy and allocates child source only when needed', async t => {
  const h = harness(t);
  assert.equal(h.context.kernelRuns, 1); assert.equal(h.context.literal, '$&');
  assert.equal(h.created.length, 0);
  const worker = h.create();
  assert.equal(worker.options, undefined, 'The bundled child must use classic worker loading.');
  const source = await resolveObjectURL(worker.url).text();
  assert.equal(source.split(kernel).length - 1, 1);
  const childContext = { ...h.context, self: new EventTarget(), kernelRuns: 0 };
  runInNewContext(source, childContext);
  childContext.self.dispatchEvent(new MessageEvent('message', { data: worker.assets }));
  const parent = new WebAssembly.Instance(await h.context.__FORMCAD_KERNEL_MODULE__);
  const child = new WebAssembly.Instance(await childContext.__FORMCAD_KERNEL_MODULE__);
  new Uint8Array(parent.exports.memory.buffer)[0] = 42;
  assert.equal(new Uint8Array(child.exports.memory.buffer)[0], 0);
  assert.equal(childContext.kernelRuns, 1); assert.equal(childContext.literal, '$&');
  assert.equal(h.created.length, 1, 'A leaf definition worker must not eagerly create its own nested source.');
  worker.terminate();
});

test('concurrent offline starts and reopen share a compilation and release all parent URLs', async t => {
  const h = harness(t);
  const assets = await readFile(new URL('../src/static/offline-assets.js', import.meta.url), 'utf8');
  const embedded = {
    'formcad-kernel-source': { textContent: await source.text() },
    'formcad-kernel-wasm': { textContent: Buffer.from(wasm).toString('base64') },
  };
  let compilations = 0;
  const context = { ...h.context, window: {}, atob, document: { getElementById: id => embedded[id] },
    WebAssembly: { compile(bytes) { compilations++; return WebAssembly.compile(bytes); } } };
  runInNewContext(assets, context);
  const start = () => {
    const worker = context.window.__FORMCAD_ASSETS__.createKernelWorker();
    return new Promise(resolve => worker.addEventListener('assets', () => resolve(worker), { once: true }));
  };
  const first = await Promise.all([start(), start()]);
  first.forEach(worker => worker.terminate());
  const reopened = await start();
  for (const worker of [...first, reopened]) {
    assert.equal(resolveObjectURL(worker.url), undefined);
    assert.equal(await worker.assets.source.text(), await source.text());
    assert(new WebAssembly.Instance(worker.assets.module).exports.memory instanceof WebAssembly.Memory);
  }
  assert.equal(compilations, 1);
  assert.equal(embedded['formcad-kernel-source'].textContent, '');
  assert.equal(embedded['formcad-kernel-wasm'].textContent, '');
  reopened.terminate();
});

test('a failed module handoff terminates the new child without invalidating a live sibling', t => {
  const h = harness(t), live = h.create();
  h.failMessage();
  assert.throws(h.create, { name: 'DataCloneError' });
  assert.equal(h.workers[1].terminations, 1);
  assert(resolveObjectURL(live.url));
  live.terminate();
  assert.equal(resolveObjectURL(live.url), undefined);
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
