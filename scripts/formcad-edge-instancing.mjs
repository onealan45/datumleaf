import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import puppeteer from 'puppeteer';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, process.argv[2] || 'reports/edge-instancing/browser.json');
const gpuMode = process.env.FORMCAD_TEST_GPU || (process.platform === 'win32' ? 'hardware' : 'software');
assert(['hardware', 'software'].includes(gpuMode), 'FORMCAD_TEST_GPU must be hardware or software.');
await mkdir(dirname(output), { recursive: true });
const sourcePaths = ['src/static/formcad-render-batches.js', 'src/static/vendor/three.module.min.js', 'src/static/vendor/three.core.min.js'];
const sources = Object.fromEntries(await Promise.all(sourcePaths.map(async path => [path, await readFile(resolve(root, path))])));
const server = createServer((request, response) => {
  const path = (request.url || '/').slice(1);
  if (path === '') { response.setHeader('content-type', 'text/html'); response.end('<!doctype html><html><body style="margin:0"></body></html>'); }
  else if (path === 'favicon.ico') { response.statusCode = 204; response.end(); }
  else if (sources[path]) { response.setHeader('content-type', 'text/javascript'); response.end(sources[path]); }
  else { response.statusCode = 404; response.end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const report = { schema: 'datumleaf.edge-instancing-browser/v1', ok: false,
  scope: 'Actual WebGL edge rendering, clipping, colors, selected-edge fallback and disposal. This focused check is not full offline or T16 acceptance.',
  environment: { platform: process.platform, requestedGpuMode: gpuMode },
  sources: Object.fromEntries(Object.entries(sources).map(([path, bytes]) => [path, createHash('sha256').update(bytes).digest('hex')])),
  pageErrors: [], consoleErrors: [] };
let browser;
try {
  browser = await puppeteer.launch({ headless: true, executablePath: process.env.PUPPETEER_EXECUTABLE_PATH,
    args: [...(process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
      ...(gpuMode === 'software' ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [])] });
  const page = await browser.newPage();
  await page.setViewport({ width: 768, height: 512, deviceScaleFactor: 1 });
  page.on('pageerror', error => report.pageErrors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.consoleErrors.push(message.text()); });
  await page.goto('http://127.0.0.1:' + server.address().port);
  report.checks = await page.evaluate(async () => {
    const THREE = await import('/src/static/vendor/three.module.min.js');
    const { createEdgeTemplate, createMergedEdgeBuffers, createSharedEdgeBatches } = await import('/src/static/formcad-render-batches.js');
    const key = value => JSON.stringify(value);
    const renderer = new THREE.WebGLRenderer({ antialias: false });
    renderer.setSize(768, 512); renderer.setClearColor(0x15191f); renderer.localClippingEnabled = true;
    document.body.append(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-24, 24, 16, -16, 0.1, 100);
    camera.position.set(0, 0, 50); camera.lookAt(0, 0, 0);
    const target = new THREE.WebGLRenderTarget(768, 512);
    const pixels = () => { const data = new Uint8Array(768 * 512 * 4); renderer.readRenderTargetPixels(target, 0, 0, 768, 512, data); return data; };
    const template = createEdgeTemplate(THREE, [
      { sig: { name: 'square' }, points: Float32Array.of(-2, -2, 0, 2, -2, 0, 2, 2, 0, -2, 2, 0, -2, -2, 0) },
      { sig: { name: 'diagonal' }, points: Float32Array.of(-2, -2, 0, 2, 2, 0) },
    ]);
    const lines = Array.from({ length: 8 }, (_, index) => {
      const object = new THREE.LineSegments(template.geometry, new THREE.LineBasicMaterial());
      object.matrix.makeRotationZ(index * Math.PI / 4);
      if (index === 7) object.matrix.multiply(new THREE.Matrix4().makeScale(-1, 1, 1));
      object.matrix.setPosition((index % 4) * 11 - 16.5, index < 4 ? -6 : 6, 0);
      object.userData = { edgeEntries: template.entries, baseColor: [0x57cbff, 0xffe080, 0xff735f, 0xa6e39e][index % 4], pickedSignatures: new Set() };
      return object;
    });
    const createMerged = values => {
      const buffers = createMergedEdgeBuffers(THREE, values, key);
      if (!buffers.vertexCount) return [];
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(buffers.positions, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(buffers.colors, 3));
      return [new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true,
        clippingPlanes: values[0].material.clippingPlanes, clipIntersection: values[0].material.clipIntersection }))];
    };
    const draw = objects => {
      scene.clear(); for (const object of objects) { object.visible = true; scene.add(object); }
      renderer.setRenderTarget(target); renderer.render(scene, camera);
      return pixels();
    };
    const dispose = objects => { for (const object of objects) { scene.remove(object); object.geometry.dispose(); object.material.dispose(); } };
    const empty = draw([]); const rows = [];
    for (const scenario of ['plain', 'clip', 'intersection', 'selection', 'visibility']) {
      for (const value of lines) {
        value.material.clippingPlanes = scenario === 'clip' ? [new THREE.Plane(new THREE.Vector3(1, 0, 0), 0)]
          : scenario === 'intersection' ? [new THREE.Plane(new THREE.Vector3(1, 0, 0), 0), new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)] : [];
        value.material.clipIntersection = scenario === 'intersection';
      }
      if (scenario === 'selection') lines[5].userData.pickedSignatures.add(key(template.entries[0].sig));
      else for (const line of lines) line.userData.pickedSignatures.clear();
      const visibleLines = scenario === 'visibility' ? lines.filter((_, index) => index % 2 === 0) : lines;
      const baseline = createMerged(visibleLines); const expected = draw(baseline); dispose(baseline);
      const shared = createSharedEdgeBatches(THREE, visibleLines);
      const optimized = [...shared.objects, ...createMerged(shared.uniqueLines)];
      const actual = draw(optimized);
      let differences = 0, painted = 0, largestDifference = 0;
      for (let index = 0; index < actual.length; index += 4) {
        let differs = false, visible = false;
        for (let channel = 0; channel < 3; channel++) {
          const delta = Math.abs(actual[index + channel] - expected[index + channel]);
          largestDifference = Math.max(largestDifference, delta); differs ||= delta > 0;
          visible ||= actual[index + channel] !== empty[index + channel];
        }
        if (differs) differences++; if (visible) painted++;
      }
      rows.push({ scenario, differingPixels: differences, paintedPixels: painted, largestChannelDifference: largestDifference,
        visibleOccurrences: visibleLines.length, fallbackLines: shared.uniqueLines.length,
        renderedLines: renderer.info.render.lines, drawCalls: renderer.info.render.calls });
      dispose(optimized);
    }
    for (const value of lines) { value.userData.pickedSignatures.clear(); value.material.clippingPlanes = []; value.material.clipIntersection = false; }
    const lifetime = [];
    for (let cycle = 0; cycle < 20; cycle++) {
      const shared = createSharedEdgeBatches(THREE, lines); draw(shared.objects);
      const opened = renderer.info.memory.geometries; dispose(shared.objects); draw([]);
      lifetime.push({ cycle: cycle + 1, opened, cleared: renderer.info.memory.geometries });
    }
    const shared = createSharedEdgeBatches(THREE, lines);
    scene.clear(); for (const object of shared.objects) { object.visible = true; scene.add(object); }
    renderer.setRenderTarget(null); renderer.render(scene, camera);
    const gl = renderer.getContext(); const debug = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererName = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return { comparisons: rows, lifetime, renderer: rendererName, unmaskedInfoAvailable: Boolean(debug),
      softwareDetected: /swiftshader|llvmpipe|softpipe|software|basic render/i.test(rendererName), glError: gl.getError() };
  });
  await page.screenshot({ path: resolve(dirname(output), 'edges.png') });
  for (const row of report.checks.comparisons) {
    assert(row.paintedPixels > 100, 'The rendered edge comparison must not be blank.');
    assert.equal(row.differingPixels, 0, row.scenario + ' must render the same actual pixels.');
  }
  assert.equal(report.checks.comparisons.find(row => row.scenario === 'selection').fallbackLines, 1);
  assert.equal(report.checks.comparisons.find(row => row.scenario === 'visibility').renderedLines, 20);
  assert(report.checks.lifetime.every(row => row.opened === 1 && row.cleared === 0));
  assert.equal(report.checks.glError, 0);
  if (gpuMode === 'hardware') assert(report.checks.unmaskedInfoAvailable && !report.checks.softwareDetected, 'A visible hardware WebGL device is required.');
  assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.consoleErrors, []);
  report.ok = true;
} catch (error) { report.failure = String(error.stack || error); process.exitCode = 1; }
finally {
  await browser?.close(); await new Promise(done => server.close(done));
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ ok: report.ok, checks: report.checks, failure: report.failure, report: output }));
}
