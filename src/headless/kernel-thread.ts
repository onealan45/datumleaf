import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parentPort, workerData, Worker } from 'node:worker_threads';

const port = parentPort;
if (!port) throw new Error('kernel-thread must run as a worker thread');

const staticDir = String((workerData as { staticDir?: unknown })?.staticDir ?? '');
if (!staticDir) throw new Error('kernel-thread requires workerData.staticDir');

(globalThis as Record<string, unknown>).__FORMCAD_CREATE_DEFINITION_WORKER__ = () => {
  const child = new Worker(new URL('./kernel-thread.js', import.meta.url), { workerData: { staticDir } });
  const target = new EventTarget();
  let terminated = false;
  const reportError = (error: Error) => {
    if (terminated) return;
    const event = new Event('error');
    Object.assign(event, { message: error.message, error });
    target.dispatchEvent(event);
  };
  child.on('message', (data: Record<string, unknown>) => target.dispatchEvent(new MessageEvent('message', { data })));
  child.on('error', reportError);
  child.on('exit', (code) => { if (code !== 0) reportError(new Error(`definition kernel thread exited with code ${code}`)); });
  return {
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    postMessage(message: Record<string, unknown>) { child.postMessage(message); },
    terminate() { terminated = true; return child.terminate(); },
  };
};

const CONTENT_TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
};
const WEB_ASSET_PREFIX = /^\/(?:static|assets\/[A-Za-z0-9]+)\//;

const toWorker = new Set<(event: { data: Record<string, unknown> }) => void>();

(globalThis as Record<string, unknown>).importScripts ??= () => {
  throw new Error('importScripts is not supported in the headless kernel thread');
};
(globalThis as Record<string, unknown>).self = {
  location: { href: pathToFileURL(path.join(staticDir, 'vendor') + path.sep).href },
  postMessage(message: Record<string, unknown>, transfer?: unknown[]) {
    if (Array.isArray(transfer) && transfer.length) {
      port.postMessage(message, transfer as Parameters<typeof port.postMessage>[1]);
    } else {
      port.postMessage(message);
    }
  },
  addEventListener(type: string, handler: (event: { data: Record<string, unknown> }) => void) {
    if (type === 'message') toWorker.add(handler);
  },
  removeEventListener(type: string, handler: (event: { data: Record<string, unknown> }) => void) {
    toWorker.delete(handler);
  },
};

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: unknown, init?: unknown) => {
  const target = typeof input === 'string' ? input : input instanceof URL ? input.pathname : null;
  if (target && WEB_ASSET_PREFIX.test(target)) {
    const relative = target.replace(WEB_ASSET_PREFIX, '');
    const file = path.join(staticDir, relative);
    if (path.relative(staticDir, file).startsWith('..')) {
      throw new Error(`static fetch escapes the static directory: ${target}`);
    }
    const bytes = await readFile(file);
    const type = CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream';
    return new Response(bytes, { status: 200, headers: { 'content-type': type } });
  }
  return realFetch(input as Parameters<typeof realFetch>[0], init as Parameters<typeof realFetch>[1]);
}) as typeof fetch;

let workerModuleReady = false;
const startupMessages: Record<string, unknown>[] = [];
const deliverMessage = (message: Record<string, unknown>) => {
  for (const deliver of [...toWorker]) deliver({ data: message });
};

port.on('message', (message: Record<string, unknown>) => {
  if (!workerModuleReady) startupMessages.push(message);
  else deliverMessage(message);
});

register('./static-hooks.js', { parentURL: import.meta.url, data: { staticDir } });
await import(pathToFileURL(path.join(staticDir, 'studio-kernel.worker.js')).href);
workerModuleReady = true;
for (const message of startupMessages.splice(0)) deliverMessage(message);
