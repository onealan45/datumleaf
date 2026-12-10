import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import {
  FORMCAD_EQUIPMENT_FAMILIES, FORMCAD_EQUIPMENT_TEMPLATES,
  createEquipmentProject, updateEquipmentParameters, equipmentAnalyticVolume,
  createAutomationProject, createProcessProject,
} from '../src/static/formcad-equipment.js';
import { canonicalStudioV5Project } from '../src/static/studio-v5-runtime-document.js';
import { parseStudioV5Project } from '../src/static/studio-project-v5.js';
import { solveStudioV5Assembly } from '../src/static/studio-v5-assembly.js';
import { createAssemblyDrawingPlan } from '../src/static/studio-assembly-drawing-plan.js';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const writeExamples = process.argv.includes('--write-examples');
const reportIndex = process.argv.indexOf('--report');
if (reportIndex >= 0 && (!process.argv[reportIndex + 1] || process.argv[reportIndex + 1].startsWith('--'))) throw new Error('--report requires a path');
const reportPath = reportIndex >= 0 ? resolve(process.cwd(), process.argv[reportIndex + 1]) : resolve(root, 'reports/formcad-equipment-results.json');
const report = { schema: 'formcad.equipment-test/v1', timestamp: new Date().toISOString(), node: process.version, platform: process.platform, families: [], examples: [], templateCount: FORMCAD_EQUIPMENT_TEMPLATES.length, evidence: 'production OpenCascade worker, exact BRep and analytic volumes; no vendor or Windows certification' };
let revision = 0;
const kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') });

function roundtrip(project) {
  const first = JSON.stringify(canonicalStudioV5Project(project));
  const reopened = parseStudioV5Project(first);
  assert.equal(JSON.stringify(canonicalStudioV5Project(reopened)), first, 'canonical open/save changed the project');
  return reopened;
}

async function rebuild(project, label) {
  const start = performance.now();
  const result = await kernel.request({ kind: 'rebuild', requestId: 'equipment-' + (++revision), projectId: project.projectId, revision, document: project }, 180000);
  assert.equal(result.kind, 'rebuild-result', label + ': wrong worker response');
  assert.deepEqual(result.errors, [], label + ': exact worker errors');
  assert.ok(result.bodies.length > 0, label + ': no bodies');
  for (const body of result.bodies) {
    assert.equal(body.error, null, label + ': body error');
    assert.equal(body.geometry.valid, true, label + ': invalid geometry');
    assert.equal(body.geometry.brepValid, true, label + ': invalid BRep');
    assert.equal(body.geometry.solidCount, 1, label + ': expected one connected solid per component');
    assert.ok(body.geometry.volume > 0, label + ': nonpositive exact volume');
    assert.equal(body.lastValid, false, label + ': stale fallback is not acceptance');
  }
  return { result, elapsedMs: Number((performance.now() - start).toFixed(3)) };
}

try {
  await kernel.waitForKernel();
  assert.equal(FORMCAD_EQUIPMENT_FAMILIES.length, 8);
  assert.equal(new Set(FORMCAD_EQUIPMENT_TEMPLATES.map((entry) => entry.id)).size, 10);
  for (const family of FORMCAD_EQUIPMENT_FAMILIES) {
    const original = createEquipmentProject(family.id);
    const frozenBefore = JSON.stringify(original);
    const initial = roundtrip(original);
    const part = initial.partDefinitions[0];
    assert.equal(part.metadata.provenance.vendor, null);
    assert.equal(part.metadata.provenance.certificationStatus, 'not-certified');
    assert.ok(part.metadata.partNumber && part.metadata.material);
    assert.ok(part.features.length >= 2 && part.parameters.length > 0);
    const before = await rebuild(initial, family.id);
    const initialVolume = before.result.bodies[0].geometry.volume;
    const expectedInitialVolume = equipmentAnalyticVolume(family.id);
    assert.ok(Math.abs(initialVolume - expectedInitialVolume) <= Math.max(1e-5, expectedInitialVolume * 1e-8), family.id + ': analytic baseline volume mismatch ' + initialVolume + ' vs ' + expectedInitialVolume);
    const edited = roundtrip(updateEquipmentParameters(initial, part.id, family.exampleEdit));
    assert.equal(JSON.stringify(original), frozenBefore, 'parameter edit mutated original document');
    assert.equal(edited.partDefinitions[0].metadata.partNumber, part.metadata.partNumber, 'parameter edit must retain the assigned PN');
    const after = await rebuild(edited, family.id + ' edited');
    const editedVolume = after.result.bodies[0].geometry.volume;
    const expectedEditedVolume = equipmentAnalyticVolume(family.id, family.exampleEdit);
    assert.ok(Math.abs(editedVolume - expectedEditedVolume) <= Math.max(1e-5, expectedEditedVolume * 1e-8), family.id + ': analytic edited volume mismatch ' + editedVolume + ' vs ' + expectedEditedVolume);
    assert.notEqual(editedVolume, initialVolume, family.id + ': edit did not affect exact geometry');
    const evidence = { familyId: family.id, status: 'passed', features: part.features.length, parameters: part.parameters.length, initialVolumeMm3: initialVolume, expectedInitialVolumeMm3: expectedInitialVolume, editedVolumeMm3: editedVolume, expectedEditedVolumeMm3: expectedEditedVolume, edit: family.exampleEdit, initialRebuildMs: before.elapsedMs, editedRebuildMs: after.elapsedMs, canonicalReopen: true, immutableEdit: true, validConnectedSolid: true };
    report.families.push(evidence);
    console.log(JSON.stringify(evidence));
  }
  assert.throws(() => createEquipmentProject('aluminum-extrusion', { width: 20 }), (error) => error.code === 'FORMCAD_EQUIPMENT_PARAMETER_INVALID');
  assert.throws(() => createEquipmentProject('pneumatic-cylinder', { extension: 101 }), (error) => error.code === 'FORMCAD_EQUIPMENT_PARAMETER_INVALID');
  assert.throws(() => createEquipmentProject('bearing', { bore_dia: 40 }), (error) => error.code === 'FORMCAD_EQUIPMENT_PARAMETER_INVALID');
  assert.throws(() => createEquipmentProject('linear-rail', { length: 10 }), (error) => error.code === 'FORMCAD_EQUIPMENT_PARAMETER_INVALID');
  assert.throws(() => createEquipmentProject('motor', { unknown: 1 }), (error) => error.code === 'FORMCAD_EQUIPMENT_PARAMETER_INVALID');
  report.invalidDimensionsRejected = ['overlapping extrusion slots', 'cylinder overstroke', 'inverted bearing diameters', 'rail holes outside stock', 'unknown parameters'];

  for (const [filename, factory, expectedLeaves] of [['automation-cell.mcad', createAutomationProject, 57], ['process-equipment.mcad', createProcessProject, 129]]) {
    const project = roundtrip(factory());
    const solution = solveStudioV5Assembly(project, project.rootDocument.assemblyId);
    assert.deepEqual(solution.errors, []);
    assert.equal(solution.leafOccurrences.length, expectedLeaves);
    const bom = createAssemblyDrawingPlan(project, solution);
    assert.equal(bom.bom.reduce((total, row) => total + row.quantity, 0), expectedLeaves);
    assert.ok(bom.bom.every((entry) => entry.partNumber && entry.description));
    assert.ok(bom.bom.length < 100, 'demo must fit the bounded drawing BOM plan');
    assert.ok(bom.bom.some((entry) => entry.partNumber.startsWith('ISO4017-M')), 'configured fastener PN missing');
    const exact = await rebuild(project, filename);
    assert.equal(exact.result.bodies.length, expectedLeaves);
    const exampleEvidence = {
      file: filename, status: 'passed', partDefinitions: project.partDefinitions.length,
      assemblyDefinitions: project.assemblyDefinitions.length, leafOccurrences: solution.leafOccurrences.length,
      bomRows: bom.bom.length, bomQuantity: expectedLeaves, exactRebuildMs: exact.elapsedMs,
      sourceMeshes: exact.result.bodies.filter((body) => body.mesh).length,
      canonicalReopen: true, validConnectedSolids: exact.result.bodies.length,
      fullAcceptanceT01ThroughT16: false,
    };
    if (filename === 'process-equipment.mcad') {
      exampleEvidence.nominalVolumeChecks = [];
      for (const part of project.partDefinitions) {
        const role = part.extensions?.formcadEquipment?.role;
        if (!['independent-process-chamber', 'process-chamber-lid'].includes(role)) continue;
        const p = Object.fromEntries(part.parameters.map((parameter) => [parameter.name, Number(parameter.value)]));
        const expectedVolume = role === 'independent-process-chamber'
          ? Math.PI * ((p.diameter / 2) ** 2 - (p.diameter / 2 - p.wall) ** 2) * p.height
            + Math.PI * (p.diameter / 2 - p.wall) ** 2 * p.floor
            + 2 * Math.PI * ((p.flange_dia / 2) ** 2 - (p.diameter / 2) ** 2) * p.flange_height
            - 2 * p.bolt_count * Math.PI * (p.bolt_dia / 2) ** 2 * p.flange_height
          : Math.PI / 4 * (p.diameter ** 2 - p.port_dia ** 2 - p.bolt_count * p.bolt_dia ** 2) * p.height;
        const actualVolume = exact.result.bodies.find((body) => body.occurrenceInstance?.definition?.partId === part.id)?.geometry.volume;
        assert.ok(Math.abs(actualVolume - expectedVolume) <= expectedVolume * 1e-8, part.id + ': chamber/lid volume disagrees with the complete hollow/flange/hole formula');
        exampleEvidence.nominalVolumeChecks.push({ partId: part.id, expectedVolumeMm3: expectedVolume, exactVolumeMm3: actualVolume });
      }
      assert.equal(exampleEvidence.nominalVolumeChecks.length, 6);
    }
    if (project.metadata.mechanism) {
      const mechanism = project.metadata.mechanism;
      assert.equal(solution.degreesOfFreedom.get(mechanism.movingOccurrenceId), 1);
      const stations = [];
      for (const requested of [-180, 0, 180]) {
        const changed = structuredClone(project);
        const owningAssembly = changed.assemblyDefinitions.find((entry) => entry.id === mechanism.owningAssemblyId);
        const moving = owningAssembly.occurrences.find((entry) => entry.id === mechanism.movingOccurrenceId);
        moving.baseTransform[13] = requested;
        const canonical = roundtrip(changed);
        const solved = solveStudioV5Assembly(canonical, canonical.rootDocument.assemblyId);
        assert.deepEqual(solved.errors, []);
        const placed = solved.leafOccurrences.find((entry) => entry.sourceOccurrenceId === mechanism.movingOccurrenceId);
        const expectedY = Math.max(mechanism.minimumMm, Math.min(mechanism.maximumMm, requested));
        assert.ok(Math.abs(placed.transform[13] - expectedY) < 1e-5, 'carriage failed to respect its travel stop');
        const response = await rebuild(canonical, filename + ' travel ' + requested);
        const body = response.result.bodies.find((entry) => entry.occurrenceInstance.sourceOccurrenceId === mechanism.movingOccurrenceId);
        assert.ok(body && Math.abs((body.geometry.bounds[0][1] + body.geometry.bounds[1][1]) / 2 - expectedY) < 1e-5, 'exact placed carriage did not match solved travel');
        stations.push({ requestedMm: requested, actualMm: placed.transform[13], exactWorkerVerified: true });
      }
      exampleEvidence.mechanism = { freeDof: 1, travelMm: [mechanism.minimumMm, mechanism.maximumMm], stations };
    }
    if (writeExamples) {
      mkdirSync(resolve(root, 'examples'), { recursive: true });
      writeFileSync(resolve(root, 'examples', filename), JSON.stringify(canonicalStudioV5Project(project), null, 2) + '\n');
    }
    report.examples.push(exampleEvidence);
    console.log(JSON.stringify(exampleEvidence));
  }
  const process = createProcessProject();
  const chambers = process.partDefinitions.filter((part) => part.extensions.formcadEquipment?.role === 'independent-process-chamber');
  assert.equal(chambers.length, 3);
  assert.equal(new Set(chambers.map((part) => part.id)).size, 3);
  const untouched = JSON.stringify(chambers.slice(1));
  chambers[0].parameters.find((parameter) => parameter.name === 'height').value = 700;
  const independent = roundtrip(process);
  assert.equal(JSON.stringify(independent.partDefinitions.filter((part) => chambers.slice(1).some((other) => other.id === part.id))), untouched, 'editing one process chamber changed another independent definition');
  report.independentProcessDefinitions = true;
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ status: 'complete', reportPath, families: report.families.length, exactRebuilds: revision }));
} finally {
  await kernel.dispose();
}
