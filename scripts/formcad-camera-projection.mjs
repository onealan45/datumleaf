import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import * as THREE from '../src/static/vendor/three.module.min.js';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { createCameraProjectionProject } from '../tests/fixtures/camera-projection.mjs';
import { applyStudioCameraLens, changeStudioCameraProjection, resizeStudioCamera, studioCameraFit, studioCameraLens, studioCameraState, studioCameraVisibleHeight } from '../src/static/studio-camera.js';
import { createStudioLightweightPreview, fitStudioCameraClipping } from '../src/static/studio-lightweight-preview.js';
import { saveStudioViewOrientation, studioViewStateManager } from '../src/static/studio-view-states.js';
import { canonicalStudioV5Project, studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';
import { studioV5MultiplyMatrices } from '../src/static/studio-v5-assembly.js';
import { STUDIO_DISPLAY_PREVIEW_SCHEMA, studioDisplaySourceKey } from '../src/static/studio-project-file.js';

const root = resolve(import.meta.dirname, '..'), output = resolve(root, 'reports/camera-projection');
await mkdir(output, { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const sourcePaths = ['scripts/formcad-camera-projection.mjs', 'tests/fixtures/camera-projection.mjs', 'tests/assembly-runtime/two-part-constrained.partmode.json',
  'src/static/studio-camera.js', 'src/static/studio.js', 'src/static/studio-view-states.js', 'src/static/studio-lightweight-preview.js',
  'src/static/studio-v6-interaction.js', 'src/static/studio-v6-ui-registry.js', 'src/static/studio-kernel.worker.js', 'src/static/vendor/three.module.min.js', 'src/static/vendor/replicad_single.wasm'];
const report = { schema: 'datumleaf.camera-projection/v1', ok: false, sources: [], checks: {}, errors: [] };
for (const path of sourcePaths) report.sources.push({ path, sha256: hash(await readFile(resolve(root, path))) });
const close = (a, b, tolerance = 1e-10) => assert(Math.abs(a - b) <= tolerance, `${a} differs from ${b}`);
const { project, placements, expectedVolume } = createCameraProjectionProject();
const kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') });
try {
  await kernel.waitForKernel();
  const result = await kernel.request({ kind: 'rebuild', requestId: 'camera-source', projectId: project.projectId, revision: 1, document: project });
  assert.deepEqual(result.errors, []); assert.equal(result.bodies.length, 4);
  const templates = new Map(result.bodies.filter(body => body.mesh).map(body => [studioDisplaySourceKey(body), body.mesh]));
  const cadToScene = new THREE.Matrix4().makeRotationX(-Math.PI / 2), points = new Map();
  for (const body of result.bodies) {
    assert(body.geometry.valid && body.geometry.brepValid && !body.error && !body.lastValid);
    close(body.geometry.volume, expectedVolume, 1e-6);
    const id = body.occurrenceInstance.occurrencePath[0];
    const mesh = templates.get(studioDisplaySourceKey(body)); assert(mesh);
    const matrix = new THREE.Matrix4().fromArray(body.renderTransform).multiply(cadToScene);
    const vertices = [];
    for (let index = 0; index < mesh.vertices.length; index += 3) vertices.push(new THREE.Vector3().fromArray(mesh.vertices, index).applyMatrix4(matrix));
    const bounds = new THREE.Box3().setFromPoints(vertices), expected = placements.find(entry => entry.id === id).translation;
    close(bounds.min.x, expected[0] - 10); close(bounds.max.x, expected[0] + 10);
    close(bounds.min.y, expected[2]); close(bounds.max.y, expected[2] + 8);
    close(bounds.min.z, -expected[1] - 5); close(bounds.max.z, -expected[1] + 5);
    points.set(id, { vertices, bounds });
  }
  report.checks.nativeGeometry = { exactBodies: 4, independentVolumeMm3: expectedVolume, placements: 4, sharedTemplates: templates.size };

  const target = new THREE.Vector3(0, 20, 0);
  let camera = new THREE.PerspectiveCamera(45, 1.5, .1, 8000);
  camera.position.set(0, 20, 250); camera.lookAt(target); camera.updateMatrixWorld(true);
  const projectedWidth = (camera, id) => {
    const { vertices, bounds } = points.get(id);
    const projected = vertices.filter(point => Math.abs(point.z - bounds.max.z) < 1e-7).map(point => point.clone().project(camera));
    assert(projected.length >= 4);
    return Math.max(...projected.map(point => point.x)) - Math.min(...projected.map(point => point.x));
  };
  const perspectiveWidths = Object.fromEntries([...points.keys()].map(id => [id, projectedWidth(camera, id)]));
  close(perspectiveWidths['equal-left'], perspectiveWidths['equal-right']);
  const expectedPerspectiveRatio = (250 - points.get('depth-far').bounds.max.z) / (250 - points.get('depth-near').bounds.max.z);
  close(perspectiveWidths['depth-near'] / perspectiveWidths['depth-far'], expectedPerspectiveRatio);
  assert(expectedPerspectiveRatio > 1.2);
  const originalHeight = studioCameraVisibleHeight(camera, target), originalPosition = camera.position.clone();
  camera = changeStudioCameraProjection(THREE, camera, 'orthographic', target);
  assert(camera instanceof THREE.OrthographicCamera && !camera.isPerspectiveCamera);
  close(studioCameraVisibleHeight(camera, target), originalHeight); close(camera.position.distanceTo(originalPosition), 0);
  const orthographicWidths = Object.fromEntries([...points.keys()].map(id => [id, projectedWidth(camera, id)]));
  for (const value of Object.values(orthographicWidths)) close(value, orthographicWidths['equal-left']);
  report.checks.actualProjection = { perspectiveWidths, expectedPerspectiveRatio, orthographicWidths, targetPlaneHeightUnchanged: true };

  const bounds = points.get('depth-near').bounds;
  const edge = (z) => [new THREE.Vector3(bounds.min.x, bounds.max.y, z), new THREE.Vector3(bounds.max.x, bounds.max.y, z)];
  const direction = (edge, camera) => { const a = edge[0].clone().project(camera), b = edge[1].clone().project(camera); return new THREE.Vector2(b.x - a.x, b.y - a.y).normalize(); };
  const cross = camera => { const a = direction(edge(bounds.min.z), camera), b = direction(edge(bounds.max.z), camera); return a.x * b.y - a.y * b.x; };
  camera.position.set(160, 110, 240); camera.lookAt(target); camera.updateMatrixWorld(true);
  const parallelCross = cross(camera); close(parallelCross, 0);
  camera = changeStudioCameraProjection(THREE, camera, 'perspective', target);
  const convergingCross = cross(camera); assert(Math.abs(convergingCross) > 1e-3);
  report.checks.parallelLines = { orthographicNormalizedCross: parallelCross, perspectiveNormalizedCross: convergingCross };

  const allPoints = [...points.values()].flatMap(entry => entry.vertices), allBounds = new THREE.Box3().setFromPoints(allPoints);
  const center = allBounds.getCenter(new THREE.Vector3()), radius = allBounds.getSize(new THREE.Vector3()).length() / 2;
  const fitCases = [];
  for (const projection of ['perspective', 'orthographic']) for (const aspect of [16 / 9, .4]) {
    camera = changeStudioCameraProjection(THREE, camera, projection, target, aspect);
    const fit = studioCameraFit(camera, radius, aspect); applyStudioCameraLens(camera, fit, aspect);
    camera.position.copy(center).addScaledVector(new THREE.Vector3(1, .8, 1).normalize(), fit.distance);
    camera.lookAt(center); fitStudioCameraClipping(camera, center, radius); camera.updateMatrixWorld(true);
    const ndc = allPoints.map(point => point.clone().project(camera));
    assert(ndc.every(point => [point.x, point.y, point.z].every(Number.isFinite) && Math.abs(point.x) < 1 && Math.abs(point.y) < 1 && Math.abs(point.z) < 1));
    fitCases.push({ projection, aspect, maximumNdc: Math.max(...ndc.flatMap(point => [Math.abs(point.x), Math.abs(point.y)])), near: camera.near, far: camera.far });
  }
  camera.zoom = 2.5; camera.updateProjectionMatrix();
  const zoomedHeight = studioCameraVisibleHeight(camera, center);
  resizeStudioCamera(camera, 2);
  close(camera.zoom, 2.5); close(studioCameraVisibleHeight(camera, center), zoomedHeight);
  const perspective = changeStudioCameraProjection(THREE, camera, 'perspective', center);
  close(studioCameraVisibleHeight(perspective, center), zoomedHeight);
  const back = changeStudioCameraProjection(THREE, perspective, 'orthographic', center);
  close(studioCameraVisibleHeight(back, center), zoomedHeight);
  report.checks.fitResizeAndSwitch = { fitCases, zoomedHeight, roundtripHeightUnchanged: true };

  const record = studioCameraState(camera, center), beforeHash = studioV5CanonicalHash(project);
  const saved = saveStudioViewOrientation(project, { id: 'orthographic-inspection', name: 'Parallel inspection', camera: record });
  const reopened = canonicalStudioV5Project(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(studioViewStateManager(reopened).orientations[0].camera, record);
  const legacyRecord = { position: [90, 80, 130], target: [0, 5, 0], up: [0, 1, 0] };
  const legacy = saveStudioViewOrientation(project, { id: 'legacy', name: 'Legacy camera', camera: legacyRecord });
  assert.deepEqual(studioViewStateManager(legacy).orientations[0].camera, legacyRecord);
  const bad = [{ ...record, zoom: 0 }, { ...record, zoom: Infinity }, { ...record, orthographicHeight: -1 }, { ...record, orthographicHeight: NaN },
    { ...record, projection: 'parallel' }, { ...record, projection: 'perspective' }, { ...record, orthographicHeight: undefined }];
  for (const value of bad) assert.throws(() => saveStudioViewOrientation(project, { id: 'invalid', name: 'Invalid lens', camera: value }));
  assert.equal(studioV5CanonicalHash(project), beforeHash);
  assert.throws(() => studioCameraLens({ projection: 'perspective', orthographicHeight: 100 }));
  report.checks.savedViews = { exactRoundtrip: true, legacyUnchanged: true, rejectedBeforeMutation: bad.length, camera: record };

  const parent = new THREE.Group(); parent.rotation.x = -Math.PI / 2;
  const preview = createStudioLightweightPreview(THREE, parent);
  const a = cadToScene.elements, b = cadToScene.clone().invert().elements;
  preview.show({ schema: STUDIO_DISPLAY_PREVIEW_SCHEMA, templates: [...templates].map(([sourceKey, mesh]) => ({ sourceKey,
    vertices: new Float32Array(mesh.vertices), normals: new Float32Array(mesh.normals), triangles: new Uint32Array(mesh.triangles) })),
    bodies: result.bodies.map(body => ({ bodyId: body.bodyId, sourceKey: studioDisplaySourceKey(body), bodyName: body.bodyName,
      occurrencePath: body.occurrenceInstance.occurrencePath, partId: body.occurrenceInstance.definition.partId, sourceBodyId: body.sourceBodyId, visible: true, suppressed: false,
      matrix: studioV5MultiplyMatrices(b, studioV5MultiplyMatrices(body.renderTransform, a)), color: 0x93abb7 })) });
  parent.updateMatrixWorld(true);
  const rayChecks = [];
  for (const projection of ['perspective', 'orthographic']) {
    camera = changeStudioCameraProjection(THREE, camera, projection, center, 1.5);
    const fit = studioCameraFit(camera, radius, 1.5); applyStudioCameraLens(camera, fit, 1.5);
    camera.position.copy(center).add(new THREE.Vector3(0, 0, fit.distance)); camera.lookAt(center); camera.updateMatrixWorld(true);
    fitStudioCameraClipping(camera, center, radius);
    for (const body of result.bodies) {
      const hit = preview.hitPoint(camera, { left: 0, top: 0, width: 1200, height: 800 }, body.bodyId); assert(hit, `${projection} has no visible hit on ${body.bodyId}`);
      const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2(hit.x / 600 - 1, 1 - hit.y / 400), camera);
      assert.equal(preview.pick(ray)?.bodyId, body.bodyId);
      rayChecks.push({ projection, bodyId: body.bodyId });
    }
  }
  preview.clear(); assert.equal(parent.children.length, 0);
  report.checks.nativePreviewRaycasting = { hits: rayChecks, webglVerified: false };
  report.ok = true;
} catch (error) { report.errors.push(String(error.stack || error)); process.exitCode = 1; }
finally { await kernel.dispose(); await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2)); }
console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), errors: report.errors, report: resolve(output, 'report.json') }));
