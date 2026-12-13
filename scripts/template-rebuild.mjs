import assert from 'node:assert/strict';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { STUDIO_TEMPLATES, cloneStudioTemplateDocument } from '../src/static/studio-templates.js';

const volume = new Map([
  ['electronics-tray', 100 * 70 * 14 - 94 * 64 * 11],
  ['box-lid', 86 * 56 * 6 - 80 * 50 * 4],
  ['sensor-case', 48 * 34 * 18 - 43 * 29 * 15.5 - 10 * (2.5 * 18 + 4.5 * 2.5)],
  ['battery-tray', 110 * 48 * 10 - 104 * 42 * 7 - 2 * 5 * 34 * 3],
  ['motor-flange', Math.PI * (32 ** 2 - 12 ** 2 - 4 * 2.5 ** 2) * 6],
  ['servo-horn', Math.PI * (18 ** 2 - 3 ** 2 - 6 * 1.4 ** 2) * 4],
  ['router-template', (150 * 40 - 6 * Math.PI * 2.5 ** 2) * 4],
]);
const kernel = await createHeadlessKernel();
try {
  await kernel.waitForKernel();
  for (const [index, { id }] of STUDIO_TEMPLATES.entries()) {
    const document = cloneStudioTemplateDocument(id);
    const { errors, bodies } = await kernel.request({
      kind: 'rebuild', requestId: id, projectId: document.projectId, revision: index + 1, document,
    }, 180000);
    assert.deepEqual(errors, [], id);
    assert(bodies.length && bodies.every(body => !body.error && !body.lastValid && body.geometry?.valid), id);
    if (volume.has(id)) {
      assert.equal(bodies.length, 1, id);
      const { geometry, mesh } = bodies[0];
      assert.equal(geometry.solidCount, 1, id);
      assert(Math.abs(geometry.volume - volume.get(id)) < 0.001, id + ' volume ' + geometry.volume);
      for (const key of ['Faces', 'Edges', 'Vertices']) {
        const counts = mesh.topologyCounts;
        assert(counts[key.toLowerCase()] > 0, id + ' ' + key);
        assert.equal(counts['named' + key], counts[key.toLowerCase()], id + ' ' + key);
      }
    }
    console.log(id, bodies.length, bodies[0].geometry.volume);
  }
  console.log(STUDIO_TEMPLATES.length + ' templates passed');
} finally {
  await kernel.dispose();
}
