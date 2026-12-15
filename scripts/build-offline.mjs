import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { Script } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { fingerprintInputs } from './formcad-release-evidence.mjs';
import { wrapOfflineKernelSource } from './offline-kernel-bootstrap.mjs';
import { renderPage } from '../src/page.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const staticRoot = resolve(root, 'src/static');
const out = resolve(root, 'dist');
const outputFile = 'Datumleaf.html';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const escapeScript = (value) => value.replace(/<\/script/gi, '<\\/script');
const wasm = await readFile(resolve(staticRoot, 'vendor/replicad_single.wasm'));
function packedScript(id, bytes) {
  const compressed = gzipSync(bytes, { level: 9 });
  return `<script id="${id}" type="application/gzip" data-sha256="${sha256(compressed)}">${compressed.toString('base64')}</script>`;
}
const transforms = [];
const contentSecurityPolicy = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'";

const offlinePlugin = {
  name: 'formcad-offline-resources',
  setup(bundler) {
    bundler.onResolve({ filter: /^\/static\// }, ({ path }) => ({ path: resolve(staticRoot, path.slice(8).split('?')[0]) }));
    bundler.onLoad({ filter: /studio(?:-kernel\.worker)?\.js$/ }, async ({ path }) => {
      let contents = await readFile(path, 'utf8');
      if (path === resolve(staticRoot, 'studio.js')) {
        const pattern = /new Worker\('\/static\/studio-kernel\.worker\.js', \{ type: 'module' \}\)/g;
        const count = [...contents.matchAll(pattern)].length;
        if (count !== 2) throw new Error(`Expected 2 production kernel constructors, found ${count}`);
        contents = contents.replace(pattern, 'globalThis.__FORMCAD_ASSETS__.createKernelWorker()');
        transforms.push({ file: 'studio.js', operation: 'inline-worker-construction', count });
      }
      if (path === resolve(staticRoot, 'studio-kernel.worker.js')) {
        const factory = "const OC = await ocFactory.default({\n      locateFile: () => '/static/vendor/replicad_single.wasm',\n    });";
        if (!contents.includes(factory)) throw new Error('Kernel factory initialization changed; update offline transform.');
        contents = contents.replace(factory, `const wasmModule = await globalThis.__FORMCAD_KERNEL_MODULE__;\n    const OC = await ocFactory.default({\n      instantiateWasm(imports, receiveInstance) {\n        const instance = new WebAssembly.Instance(wasmModule, imports);\n        receiveInstance(instance, wasmModule);\n        return instance.exports;\n      },\n    });`);
        transforms.push({ file: 'studio-kernel.worker.js', operation: 'embedded-wasm-instantiation', count: 1 });
      }
      return { contents, loader: 'js', resolveDir: dirname(path) };
    });
  },
};
const options = {
  absWorkingDir: root, bundle: true, write: false, format: 'iife', platform: 'browser', target: 'chrome120',
  minify: true, legalComments: 'inline', external: ['fs', 'path', 'node:*'],
  metafile: true, plugins: [offlinePlugin], logLevel: 'warning',
};
const worker = await build({ ...options, entryPoints: [resolve(staticRoot, 'studio-kernel.worker.js')] });
const kernelSignature = sha256(sha256(worker.outputFiles[0].contents) + sha256(wasm));
const workerSource = wrapOfflineKernelSource('globalThis.__FORMCAD_EXACT_KERNEL_SHA256__=' + JSON.stringify(kernelSignature) + ';' + worker.outputFiles[0].text);
transforms.push({ file: 'scripts/offline-kernel-bootstrap.mjs', operation: 'parent-owned-nested-worker-source', count: 1 });
let html = renderPage(await readFile(resolve(root, 'src/page.html'), 'utf8'));
html = html.replace('<title>PartMode: CLI-native agentic browser CAD</title>', '<title>Datumleaf｜離線機械設計</title>');
html = html.replace(/<meta name="description" content="[^"]*" \/>/, '<meta name="description" content="Datumleaf: open-source single-file offline mechanical CAD. No installation. No cloud." />');
html = html.replace(/<link rel="canonical"[^>]*>\s*|<meta (?:property="og:|name="twitter:)[^>]*>\s*|<script type="application\/ld\+json">[^<]*<\/script>\s*/g, '');
const scriptFiles = [...html.matchAll(/<script\b[^>]*\bsrc="(\/static\/[^"?]+)(?:\?[^\"]*)?"[^>]*><\/script>/g)].map((m) => m[1]);
if (!scriptFiles.includes('/static/studio.js')) throw new Error('App entry script is absent.');
const bootstrap = await build({ ...options, entryPoints: [resolve(staticRoot, 'offline-assets.js')] });
const main = await build({ ...options, stdin: { contents: scriptFiles.map((path) => `import ${JSON.stringify(path)};`).join('\n'), resolveDir: root, sourcefile: 'offline-entry.js', loader: 'js' } });
new Script(workerSource, { filename: 'CAD-kernel.js' });
new Script(main.outputFiles[0].text, { filename: 'CAD-main.js' });
const stylesheetFiles = [...html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="(\/static\/[^"?]+)(?:\?[^\"]*)?"[^>]*>/g)].map((m) => m[1]);
for (const path of stylesheetFiles) {
  const css = await readFile(resolve(staticRoot, path.slice(8)), 'utf8');
  if (/url\(\s*["']?(?!data:)[^)]/i.test(css)) throw new Error(`CSS contains an external asset: ${path}`);
  const hrefPattern = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  html = html.replace(new RegExp(`<link\\b[^>]*\\brel="stylesheet"[^>]*\\bhref="${hrefPattern}(?:\\?[^\\"]*)?"[^>]*>`, 'g'), () => `<style data-source="${path}">${css.replace(/<\/style/gi, '<\\/style')}</style>`);
}
const icon = await readFile(resolve(staticRoot, 'datumleaf-mark.svg'));
html = html.replace(/(<link\b[^>]*rel="icon"[^>]*href=")\/static\/partmode-mark\.svg"/g, `$1data:image/svg+xml;base64,${icon.toString('base64')}"`);
html = html.replace(/<script\b[^>]*\bsrc="\/static\/[^\"]+"[^>]*><\/script>/g, '');
const notices = [];
for (const file of ['LICENSE-LGPL-2.1.txt', 'LICENSE-OCCT-exception.txt', 'LICENSE-replicad.txt', 'LICENSE-three.txt', 'NOTICE-replicad.txt']) notices.push({ name: file, text: await readFile(resolve(staticRoot, 'vendor', file), 'utf8') });
const applicationLicense = await readFile(resolve(root, 'LICENSE'), 'utf8');
notices.unshift({ name: 'Application AGPL-3.0', text: applicationLicense });
html = html.replace('</head>', () => `<script data-entry="formcad-main">${escapeScript(bootstrap.outputFiles[0].text)}</script>\n</head>`);
html = html.replace('<body ', '<body inert ');
html = html.replace('<head>', () => '<head>\n<meta http-equiv="Content-Security-Policy" content="' + contentSecurityPolicy + '">');
html = html.replace('</body>', () => [
  packedScript('formcad-kernel-source', workerSource),
  packedScript('formcad-kernel-wasm', wasm),
  `<script id="formcad-license-notices" type="application/json">${escapeScript(JSON.stringify(notices))}</script>`,
  packedScript('formcad-main', main.outputFiles[0].contents),
  '</body>',
].join('\n'));
if (/<(?:script|link)\b[^>]*(?:src|href)="\/static\//i.test(html)) throw new Error('Unembedded executable/static resource remains.');
for (const [index, script] of [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)].entries()) {
  if (!/type="application\/(json|gzip)"/.test(script[1])) new Script(script[2], { filename: 'CAD-inline-' + index + '.js' });
}
await mkdir(out, { recursive: true });
await writeFile(resolve(out, outputFile), html);
const sourcePaths = new Set([worker, main, bootstrap].flatMap(bundle => Object.keys(bundle.metafile.inputs)).filter((path) => !path.startsWith('<') && path !== 'offline-entry.js'));
sourcePaths.add('scripts/offline-kernel-bootstrap.mjs');
const sources = await Promise.all([...sourcePaths].sort().map(async (path) => {const bytes = await readFile(resolve(root, path));return { path: relative(root, resolve(root, path)).split('\\').join('/'), bytes: bytes.length, sha256: sha256(bytes) };}));
const { files: inputs, ...inputFingerprint } = await fingerprintInputs(root, true);
const manifest = {
  inputFingerprint, inputs, schema: 'formcad.offline-build/v1', output: outputFile,
  bytes: Buffer.byteLength(html), sha256: sha256(html), contentSecurityPolicy,
  wasm: { path: 'src/static/vendor/replicad_single.wasm', bytes: wasm.length, sha256: sha256(wasm) },
  workerBytes: Buffer.byteLength(workerSource), workerSha256: sha256(workerSource), mainBytes: main.outputFiles[0].contents.length,
  mainSha256: sha256(main.outputFiles[0].contents), stylesheets: stylesheetFiles, scriptFiles, transforms, sources,
};
await writeFile(resolve(out, 'offline-build.json'), JSON.stringify(manifest, null, 2)+'\n');
console.log(`Built ${manifest.output}: ${manifest.bytes.toLocaleString('en-US')} bytes, ${sources.length} embedded source modules, SHA-256 ${manifest.sha256}`);
