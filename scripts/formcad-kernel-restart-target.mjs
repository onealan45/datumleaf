import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import vm from 'node:vm';

// Exercise the production timer callbacks with a deterministic clock. This is
// a control-flow unit, not a browser, native-kernel or performance claim.
const root = resolve(import.meta.dirname, '..');
const path = 'src/static/studio.js';
const source = await readFile(resolve(root, path), 'utf8');
const start = source.indexOf('  function cancelScheduledKernelRestart() {');
const end = source.indexOf('  function handleKernelFailure(', start);
assert(start >= 0 && end > start);
const functions = source.slice(start, end);
function harness() {
  const timers = new Map(), calls = { load: 0, rebuild: 0, messages: [] };
  let serial = 0, load = async () => {};
  const context = {
    kernelRestartSequence: 0, kernelRestartTimer: null, kernelRestarting: false, kernelRestartCount: 0,
    nextKernelRestartDelay: 0, lightweightProject: null,
    target: { projectId: 'a', revision: 1, documentHash: 'hash-a' },
    liveKernelDocumentTarget: () => ({ ...context.target }),
    kernelDocumentTargetMatches: target => JSON.stringify(target) === JSON.stringify(context.target),
    setTimeout: callback => { const id = ++serial; timers.set(id, callback); return id; },
    clearTimeout: id => timers.delete(id),
    loadKernel: async () => { calls.load++; return load(); },
    rebuild: async () => { calls.rebuild++; },
    partFeatures: () => [{}],
    say: message => calls.messages.push(message),
  };
  vm.runInNewContext(functions, context);
  return { context, calls, timers, load: callback => { load = callback; },
    async run() { const callbacks = [...timers.values()]; timers.clear(); for (const callback of callbacks) await callback(); } };
}
const checks = [];
{
  const h = harness(); h.context.scheduleKernelRestart(); h.context.lightweightProject = {}; h.context.cancelScheduledKernelRestart(); await h.run();
  assert.deepEqual(h.calls, { load: 0, rebuild: 0, messages: [] }); checks.push('cancelled timer cannot load native geometry');
}
{
  const h = harness(); h.context.scheduleKernelRestart(); h.context.target = { projectId: 'b', revision: 2, documentHash: 'hash-b' }; await h.run();
  assert.deepEqual(h.calls, { load: 0, rebuild: 0, messages: [] }); checks.push('replacement target rejects an uncancelled old timer');
}
{
  const h = harness(); let resume; h.load(() => new Promise(resolve => { resume = resolve; })); h.context.scheduleKernelRestart();
  const running = h.run(); await Promise.resolve();
  h.context.target = { projectId: 'a', revision: 2, documentHash: 'hash-new-edit' };
  resume(); await running;
  assert.deepEqual(h.calls, { load: 1, rebuild: 0, messages: [] }); checks.push('same-project edit during startup prevents old rebuild');
}
{
  const h = harness(); let reject; h.load(() => new Promise((_resolve, fail) => { reject = fail; })); h.context.scheduleKernelRestart();
  const running = h.run(); await Promise.resolve(); h.context.lightweightProject = {}; reject(new Error('old startup')); await running;
  assert.deepEqual(h.calls, { load: 1, rebuild: 0, messages: [] }); checks.push('old asynchronous startup failure cannot overwrite preview status');
}
{
  const h = harness(); h.context.scheduleKernelRestart(); await h.run();
  assert.deepEqual(h.calls, { load: 1, rebuild: 1, messages: [] }); checks.push('current ordinary restart still builds exact geometry');
}
{
  const h = harness(); h.load(async () => { throw new Error('current startup'); }); h.context.scheduleKernelRestart(); await h.run();
  assert.equal(h.calls.messages.length, 1); assert.equal(h.calls.rebuild, 0); checks.push('current startup failure remains visible');
}
const output = resolve(root, 'reports/lightweight-restart/report.json');
await mkdir(resolve(root, 'reports/lightweight-restart'), { recursive: true });
const report = { ok: true, scope: 'production timer callback control-flow unit; no browser or native execution', checks,
  source: { path, sha256: createHash('sha256').update(source).digest('hex') } };
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
