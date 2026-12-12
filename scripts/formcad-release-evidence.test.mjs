import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fingerprintInputs, htmlArtifact, validateExternalEvidence, checkRelease, equipmentOutputArtifactErrors } from './formcad-release-evidence.mjs';
import { createEmptyStudioV5RuntimePartProject, studioV5CanonicalHash, canonicalStudioV5Project } from '../src/static/studio-v5-runtime-document.js';
import { sketchExtensionProject, lineExtensionSketch, arcExtensionSketch, blankSketchExtensionProject } from '../tests/fixtures/sketch-extend.mjs';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';
import { createSubassemblyEditProject, SUBASSEMBLY_IDS } from '../tests/fixtures/subassembly-edit.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const browserChecks = ['brand', 'startup', 'commandSearch', 'drawingWorkspace', 'template', 'plate100', 'plate150', 'projectRename', 'projectDownload', 'projectBackup', 'stepDownload',
  'repeatedStepOwnership', 'projectReopen', 'sameProjectIdReopen', 'stepRoundTrip', 'legacyProject',
  'rejectedProjects', 'editDuringFileRead', 'concurrentFileSelection', 'oversizedProject', 'portableProject'];

test('nested assembly evidence requires real shared scope, physical identities, BOM and exact saved hierarchy', async t => {
  const f = await fixture(t), verifier = 'Synthetic nested-assembly contract; not an actual browser execution';
  const sourcePath = 'tests/assembly-runtime/two-part-constrained.partmode.json';
  const sourceBytes = await readFile(new URL('../' + sourcePath, import.meta.url));
  const dependencies = [];
  for (const dependency of ['tests/fixtures/subassembly-edit.mjs', sourcePath, 'src/static/studio-bom.js',
    'src/static/studio-v5-runtime-document.js', 'src/static/studio-model-tree.js']) {
    const bytes = dependency === sourcePath ? sourceBytes : Buffer.from('synthetic input: ' + dependency);
    await mkdir(path.dirname(path.join(f.root, dependency)), { recursive: true }); await f.write(dependency, bytes.toString('utf8'));
    dependencies.push({ path: dependency, sha256: sha(bytes) });
  }
  await f.write('scripts/offline-subassembly-edit-smoke.mjs', verifier);
  const savedProject = createSubassemblyEditProject(JSON.parse(sourceBytes));
  savedProject.assemblyDefinitions.find(assembly => assembly.id === SUBASSEMBLY_IDS.leaf).occurrences
    .find(occurrence => occurrence.id === SUBASSEMBLY_IDS.spare).definition = { kind: 'part', partId: 'part-base-block' };
  const saved = JSON.stringify(savedProject); await f.write('reports/nested-replacement.mcad', saved);
  const measured = (replaced, root) => ({ exactBodies: root ? 6 : 3,
    totalVolume: (replaced ? 4544 : 4288) * (root ? 2 : 1), spareVolumes: Array(root ? 2 : 1).fill(replaced ? 1600 : 1344),
    bom: [{ partNumber: 'BASE-20', quantity: (replaced ? 2 : 1) * (root ? 2 : 1) },
      { partNumber: 'MOV-12', quantity: (replaced ? 1 : 2) * (root ? 2 : 1) }],
    stableIdsAndPlacements: true, unchangedPartDefinitions: true, unchangedMates: true, mateCount: 3 });
  const report = { schema: 'datumleaf.offline-subassembly-edit/v1', ok: true, htmlSha256: f.browser.html.sha256,
    verifier: { sha256: sha(verifier), dependencies }, environment: { ...f.browser.environment }, errors: [], networkRequests: [],
    checks: { initial: measured(false, true), nestedLeafEntry: { ...measured(false, false), pathDepth: 3, sharedScopeVisible: true,
      selectedOwner: SUBASSEMBLY_IDS.leaf, documentPreservedExceptActiveDefinition: true },
    sharedVisibility: { ...measured(false, true), hiddenInstances: 2 },
    treeSubassemblyNavigation: { levelsOpened: 2, originalRootRetained: true, visibleBodies: 3, staleSelectionCleared: true },
    replacement: { ...measured(true, false), cancelledDraftPreservedDocument: true },
    undoRedo: { restoredOriginalSpareVolume: 1344, restoredReplacementSpareVolume: 1600, noLostMates: true },
    returnedRoot: { ...measured(true, true), staleSelectionCleared: true }, freshContextReopen: { ...measured(true, true), noStaleNavigationState: true,
      file: { filename: 'nested-replacement.mcad', bytes: Buffer.byteLength(saved), sha256: sha(saved) }, canonicalHash: studioV5CanonicalHash(savedProject) } } };
  for (const [suffix, channel] of [['chrome', 'chrome'], ['edge', 'msedge']]) {
    const id = 'windows-' + suffix + '-offline-subassembly-edit'; f.matrix.externalGates = [{ id }];
    f.inventory.reports = { [id]: { path: 'reports/nested.json' } }; report.environment.browserChannel = channel;
    await f.write('reports/evidence.json', f.inventory); await f.write('reports/nested.json', report);
    const result = await f.external(); assert.equal(result.accepted, true, JSON.stringify(result));
  }
  for (const change of [
    r => { r.checks.nestedLeafEntry.pathDepth = 1; }, r => { r.checks.nestedLeafEntry.sharedScopeVisible = false; },
    r => { r.checks.nestedLeafEntry.selectedOwner = SUBASSEMBLY_IDS.root; }, r => { r.checks.sharedVisibility.hiddenInstances = 1; },
    r => { r.checks.treeSubassemblyNavigation.originalRootRetained = false; }, r => { r.checks.replacement.cancelledDraftPreservedDocument = false; },
    r => { r.checks.treeSubassemblyNavigation.staleSelectionCleared = false; }, r => { r.checks.returnedRoot.staleSelectionCleared = false; },
    r => { r.checks.replacement.spareVolumes = [1344]; }, r => { r.checks.returnedRoot.bom[0].quantity = 3; },
    r => { r.checks.returnedRoot.totalVolume += 1; }, r => { r.checks.freshContextReopen.mateCount = 0; },
    r => { r.checks.freshContextReopen.unchangedPartDefinitions = false; }, r => { r.checks.freshContextReopen.noStaleNavigationState = false; },
    r => { r.checks.undoRedo.noLostMates = false; }, r => { r.checks.freshContextReopen.file.filename = '../nested-replacement.mcad'; },
    r => { r.verifier.dependencies.pop(); },
  ]) {
    const changed = structuredClone(report); change(changed); await f.write('reports/nested.json', changed);
    assert.equal((await f.external()).accepted, false, String(change));
  }
  const changedProject = structuredClone(savedProject); changedProject.partDefinitions[0].metadata.partNumber = 'LOST-PN';
  const changedBytes = JSON.stringify(changedProject), changed = structuredClone(report);
  Object.assign(changed.checks.freshContextReopen.file, { bytes: Buffer.byteLength(changedBytes), sha256: sha(changedBytes) });
  changed.checks.freshContextReopen.canonicalHash = studioV5CanonicalHash(changedProject);
  await f.write('reports/nested-replacement.mcad', changedBytes); await f.write('reports/nested.json', changed);
  assert.equal((await f.external()).accepted, false, 'A hash-consistent saved project still must preserve the unrelated PN and identities.');
});

test('sketch Extend evidence requires preserved identities, actual exact solids and a matching saved document', async t => {
  const f = await fixture(t), verifier = 'Synthetic Extend evidence contract; not a browser execution';
  const dependencies = ['tests/fixtures/sketch-extend.mjs', 'src/static/studio-v5-runtime-document.js'];
  await f.write('scripts/offline-sketch-extend-smoke.mjs', verifier);
  for (const dependency of dependencies) {
    await mkdir(path.dirname(path.join(f.root, dependency)), { recursive: true }); await f.write(dependency, 'synthetic Extend input');
  }
  let project = sketchExtensionProject();
  const part = project.partDefinitions.find(entry => entry.id === project.rootDocument.partId);
  const extended = (sketch, at) => {
    sketch.entities.find(entity => entity.id === 'end').at = at;
    sketch.constraints.push({ id: 'constraint-extend-coincident-1', kind: 'coincident', a: 'end', b: 'corner' }); return sketch;
  };
  const line = extended(lineExtensionSketch(), [10, 0]), arc = extended(arcExtensionSketch(), [20, 0]);
  part.sketches.find(sketch => sketch.id === 'line-profile').constrained = line;
  part.sketches.find(sketch => sketch.id === 'arc-profile').constrained = arc;
  project = applyCadTransaction(project, { transactionId: 'synthetic-extrusions', label: 'Synthetic contract fixture', expectedRevision: 0, atomic: true,
    operations: ['line', 'arc'].map(scope => ({ kind: 'feature.extrude', input: { id: scope + '-extrude', name: scope,
      sketchId: scope + '-profile', height: 4, resultPolicy: { kind: 'new-body', bodyName: scope } } })) }).project;
  const saved = JSON.stringify(project), finalHash = studioV5CanonicalHash(project), beforeHash = sha('before Extend'), lineHash = sha('after line Extend');
  await f.write('reports/extended-profiles.mcad', saved);
  const geometry = (volume, surfaceArea, bounds, counts) => ({ valid: true, brepValid: true, solidCount: 1, volume, surfaceArea, bounds,
    faceCount: counts.face, edgeCount: counts.edge, vertexCount: counts.vertex });
  const lineCounts = { face: 6, edge: 12, vertex: 8 }, arcCounts = { face: 4, edge: 6, vertex: 4 };
  const humanSketch = structuredClone(line);
  humanSketch.entities.push({ id: 'guide-a', kind: 'point', at: [10, -4], fixed: true }, { id: 'guide-b', kind: 'point', at: [10, 12] },
    { id: 'guide', kind: 'line', a: 'guide-a', b: 'guide-b', construction: true });
  humanSketch.constraints.push({ kind: 'pointOnLine', point: 'end', line: 'guide' });
  const humanProject = applyCadTransaction(blankSketchExtensionProject(), { transactionId: 'synthetic-human-geometry', label: 'Synthetic human geometry contract', expectedRevision: 0, atomic: true,
    operations: [{ kind: 'sketch.constrained.create', input: { id: 'human-profile', name: 'Human profile', plane: 'XY', z: 0, constrained: humanSketch } },
      { kind: 'feature.extrude', input: { id: 'human-extrude', name: 'Human rectangle', sketchId: 'human-profile', height: 4, resultPolicy: { kind: 'new-body', bodyName: 'Human rectangle' } } }] }).project;
  const humanSaved = JSON.stringify(humanProject), humanHash = studioV5CanonicalHash(humanProject);
  await f.write('reports/authored-construction.mcad', humanSaved);
  const report = { schema: 'datumleaf.offline-sketch-extend/v1', ok: true, htmlSha256: f.browser.html.sha256,
    verifier: { sha256: sha(verifier), dependencies: dependencies.map(path => ({ path, sha256: sha('synthetic Extend input') })) },
    environment: f.browser.environment, errors: [], networkRequests: [],
    downloads: [{ filename: 'extended-profiles.mcad', sha256: sha(saved), bytes: Buffer.byteLength(saved) },
      { filename: 'authored-construction.mcad', sha256: sha(humanSaved), bytes: Buffer.byteLength(humanSaved) }],
    checks: {
      humanAuthoredConstruction: { emptyStart: { sketches: 0, features: 0, bodies: 0 }, sketchId: 'human-profile',
        guide: { entityId: 'guide', a: 'guide-a', b: 'guide-b', start: [10, -4], end: [10, 12], construction: true },
        line: { entityId: 'extend-line', a: 'a', b: 'end', start: [0, 0], before: [6, 0], after: [10, 0] },
        sourceIdsAndConstraintsPreserved: true, guideUnchanged: true, constrained: humanSketch,
        body: { bodyId: 'body-human-extrude', geometry: geometry(320, 304, [[0, 0, 0], [10, 8, 4]], lineCounts), lastValid: false },
        canonicalHash: humanHash, reopenedHash: humanHash, projectSha256: sha(humanSaved),
        closedPathCompatibility: { lines: 4, points: 4, cancelledDraftPreservedDocument: true } },
      bilingualTool: { english: 'Extend', traditionalChinese: '延伸', visible: true },
      uniqueAndFiniteSelection: { endpointMessage: 'overlapping endpoints are ambiguous', boundaryMessage: 'overlapping boundaries are ambiguous',
        finiteMessage: 'No forward intersection', draftUnchanged: true, activeDocumentHash: beforeHash, beforeDocumentHash: beforeHash },
      drivingDimensionRefused: { message: 'Extend conflicts with an existing constraint', constraint: { kind: 'length', line: 'extend-line', value: 6 },
        beforeDraftSha256: sha('unchanged constrained draft'), afterDraftSha256: sha('unchanged constrained draft'), activeDocumentUnchanged: true },
      lineExtension: { constrained: line, status: 'ok', dof: 0, sourceEntityId: 'extend-line', sourcePointId: 'end', endpoint: [10, 0], documentHash: lineHash },
      arcExtension: { constrained: arc, status: 'ok', dof: 0, sourceEntityId: 'extend-arc', sourcePointId: 'end', endpoint: [20, 0] },
      undoRedo: { beforeHash, undoHash: beforeHash, extendedHash: lineHash, redoHash: lineHash },
      exactExtrusions: { bodies: [
        { bodyId: 'body-line-extrude', geometry: geometry(320, 304, [[0, 0, 0], [10, 8, 4]], lineCounts), lastValid: false },
        { bodyId: 'body-arc-extrude', geometry: geometry(200 * Math.PI, 140 * Math.PI + 80, [[20, 0, 0], [40, 10, 4]], arcCounts), lastValid: false }],
        named: [{ bodyId: 'body-line-extrude', counts: lineCounts }, { bodyId: 'body-arc-extrude', counts: arcCounts }] },
      freshContextReopen: { beforeHash: finalHash, afterHash: finalHash, exactGeometryUnchanged: true, projectSha256: sha(saved), lineEndpoint: [10, 0], arcEndpoint: [20, 0] },
    } };
  for (const [suffix, channel] of [['chrome', 'chrome'], ['edge', 'msedge']]) {
    const id = 'windows-' + suffix + '-offline-sketch-extend';
    f.matrix.externalGates = [{ id }]; f.inventory.reports = { [id]: { path: 'reports/extend.json' } };
    report.environment.browserChannel = channel;
    await f.write('reports/evidence.json', f.inventory); await f.write('reports/extend.json', report);
    const result = await f.external(); assert.equal(result.accepted, true, JSON.stringify(result));
  }
  for (const change of [
    r => { delete r.checks.humanAuthoredConstruction; },
    r => { r.checks.humanAuthoredConstruction.emptyStart.sketches = 1; },
    r => { r.checks.humanAuthoredConstruction.guide.construction = false; },
    r => { delete r.checks.humanAuthoredConstruction.constrained.entities.find(e => e.id === 'guide').construction; },
    r => { r.checks.humanAuthoredConstruction.line.before = [10, 0]; },
    r => { r.checks.humanAuthoredConstruction.constrained.constraints = r.checks.humanAuthoredConstruction.constrained.constraints.filter(c => c.kind !== 'pointOnLine'); },
    r => { r.checks.humanAuthoredConstruction.closedPathCompatibility.lines = 3; },
    r => { r.checks.humanAuthoredConstruction.body.geometry.bounds[0][1] = -4; },
    r => { r.downloads = r.downloads.filter(item => item.filename !== 'authored-construction.mcad'); },
    r => { r.checks.uniqueAndFiniteSelection.endpointMessage = 'picked first endpoint'; },
    r => { r.checks.uniqueAndFiniteSelection.boundaryMessage = 'picked all boundaries'; },
    r => { r.checks.uniqueAndFiniteSelection.finiteMessage = 'boundary extended too'; },
    r => { r.checks.uniqueAndFiniteSelection.activeDocumentHash = sha('mutated'); },
    r => { r.checks.drivingDimensionRefused.afterDraftSha256 = sha('constraint dropped'); },
    r => { r.checks.drivingDimensionRefused.constraint.driving = false; },
    r => { r.checks.lineExtension.constrained.entities.find(e => e.id === 'end').at = [9, 0]; },
    r => { r.checks.lineExtension.constrained.constraints[1].driving = true; },
    r => { r.checks.arcExtension.constrained.entities.find(e => e.id === 'extend-arc').ccw = false; },
    r => { r.checks.arcExtension.constrained.constraints.at(-1).b = 'a'; },
    r => { r.checks.lineExtension.sourcePointId = 'replacement-point'; },
    r => { r.checks.undoRedo.redoHash = sha('wrong redo'); },
    r => { r.checks.exactExtrusions.bodies[1].geometry.volume = 100 * Math.PI; },
    r => { r.checks.exactExtrusions.bodies[1].lastValid = true; },
    r => { r.checks.exactExtrusions.bodies[1].geometry.bounds[1][1] = 9; },
    r => { r.checks.exactExtrusions.named[1].counts.edge = 5; },
    r => { r.checks.freshContextReopen.afterHash = sha('wrong reopen'); },
    r => { r.downloads[0].filename = '../outside.mcad'; },
    r => { r.verifier.dependencies.pop(); },
  ]) {
    const changed = structuredClone(report); change(changed); await f.write('reports/extend.json', changed);
    assert.equal((await f.external()).accepted, false, String(change));
  }
  await f.write('reports/extend.json', report); await f.write('reports/extended-profiles.mcad', 'substituted artifact');
  assert.equal((await f.external()).accepted, false);
  const noSolids = structuredClone(project); Object.assign(noSolids.partDefinitions[0], { features: [], featureOrder: [], bodies: [] });
  const changed = structuredClone(report), noSolidsBytes = JSON.stringify(noSolids), noSolidsHash = studioV5CanonicalHash(noSolids);
  changed.downloads[0].sha256 = sha(noSolidsBytes); changed.downloads[0].bytes = Buffer.byteLength(noSolidsBytes);
  Object.assign(changed.checks.freshContextReopen, { beforeHash: noSolidsHash, afterHash: noSolidsHash, projectSha256: sha(noSolidsBytes) });
  await f.write('reports/extended-profiles.mcad', noSolidsBytes); await f.write('reports/extend.json', changed);
  assert.equal((await f.external()).accepted, false, 'Correct hashes cannot substitute sketches for the actually extruded solids');
});

test('status evidence binds file receipts, independent system DOF, actual progress and a real saved artifact', async t => {
  const f = await fixture(t);
  const verifier = 'Synthetic status evidence contract; not an executed browser test';
  const dependency = 'tests/assembly-runtime/two-part-constrained.partmode.json';
  await f.write('scripts/offline-status-smoke.mjs', verifier);
  await mkdir(path.dirname(path.join(f.root, dependency)), { recursive: true }); await f.write(dependency, 'synthetic status fixture');
  const project = canonicalStudioV5Project(createEmptyStudioV5RuntimePartProject({ projectId: 'status-fixed', name: 'Status fixture', units: 'in' }));
  const saved = JSON.stringify(project) + '\n', savedHash = studioV5CanonicalHash(project);
  const opened = structuredClone(project); opened.units = 'mm';
  await f.write('reports/saved-status-project.mcad', saved);
  const receipt = (state, dirty) => ({ state, dirty: String(dirty), text: 'Actual visible receipt' });
  const progress = [{ projectId: 'status-fixed', state: 'working', phase: 'definitions', completed: '1', total: '2', text: 'Rebuilding 1 / 2', sourceText: 'Rebuilding 1 / 2' }];
  const report = { schema: 'datumleaf.offline-status/v1', ok: true, htmlSha256: f.browser.html.sha256,
    environment: f.browser.environment, errors: [], networkRequests: [], progress,
    verifier: { sha256: sha(verifier), dependencies: [{ path: dependency, sha256: sha('synthetic status fixture') }] },
    downloads: [{ path: 'saved-status-project.mcad', sha256: sha(saved), bytes: Buffer.byteLength(saved) }],
    checks: {
      selectionCount: { actualTreeClick: true, actualCanvasClear: true, documentUnchanged: true, selected: { count: '1' }, cleared: { count: '0' } },
      projectFileDirty: { opened: receipt('opened', false), changed: receipt('unsaved', true), undone: receipt('opened', false),
        redone: receipt('unsaved', true), downloaded: receipt('downloaded', false), subsequentEdit: receipt('unsaved', true),
        recoveryCannotMarkFileSaved: true, savedSha256: sha(saved), openedCanonicalHash: studioV5CanonicalHash(opened), savedCanonicalHash: savedHash },
      freshContextReopen: { newContext: true, canonicalHash: savedHash, savedSha256: sha(saved), file: receipt('opened', false) },
      bilingual: { english: { selection: '0 selected', file: 'Unsaved project file changes', constraints: '0 DOF' },
        traditionalChinese: { selection: '已選取 0 項', file: '專案檔有未儲存變更', constraints: '0 自由度' } },
      constraintsAndFailures: { fixed: { state: 'fully-constrained', dof: '0', conflicts: '0' },
        floating: { state: 'under-constrained', dof: '6', conflicts: '0' }, coupled: { state: 'under-constrained', dof: '6', conflicts: '0', occurrenceMobilitySum: 12 },
        conflict: { state: 'conflict', conflicts: '1' }, conflictSet: ['mate-corner-x', 'status-conflicting-distance'],
        kernelFailure: { state: 'failed' }, part: { state: 'none' }, finalKernel: { state: 'idle' } },
      actualKernelProgress: { observedStates: 1, actualCompletedProgress: progress, finalIdle: true },
    } };
  for (const [suffix, channel] of [['chrome', 'chrome'], ['edge', 'msedge']]) {
    const id = 'windows-' + suffix + '-offline-status';
    f.matrix.externalGates = [{ id }]; f.inventory.reports = { [id]: { path: 'reports/status.json' } };
    report.environment.browserChannel = channel;
    await f.write('reports/evidence.json', f.inventory); await f.write('reports/status.json', report);
    const result = await f.external(); assert.equal(result.accepted, true, JSON.stringify(result));
  }
  for (const change of [
    r => { r.checks.selectionCount.selected.count = '0'; },
    r => { r.checks.selectionCount.documentUnchanged = false; },
    r => { r.checks.projectFileDirty.changed.dirty = 'false'; },
    r => { r.checks.projectFileDirty.recoveryCannotMarkFileSaved = false; },
    r => { r.checks.projectFileDirty.downloaded.state = 'persisted'; },
    r => { r.checks.projectFileDirty.subsequentEdit.dirty = 'false'; },
    r => { r.checks.freshContextReopen.newContext = false; },
    r => { r.checks.freshContextReopen.canonicalHash = sha('different document'); },
    r => { r.checks.constraintsAndFailures.coupled.dof = '12'; },
    r => { r.checks.constraintsAndFailures.conflictSet = ['unrelated-mate']; },
    r => { r.checks.constraintsAndFailures.kernelFailure.state = 'idle'; },
    r => { r.checks.constraintsAndFailures.part.dof = '6'; },
    r => { r.checks.bilingual.traditionalChinese.selection = '0 selected'; },
    r => { r.progress = []; },
    r => { r.progress[0].sourceText = 'Different actual progress'; },
    r => { r.progress[0].total = '0'; },
    r => { r.checks.actualKernelProgress.actualCompletedProgress = []; },
    r => { r.downloads[0].path = '../outside.mcad'; },
    r => { r.verifier.dependencies[0].sha256 = sha('different input'); },
  ]) {
    const changed = structuredClone(report); change(changed); await f.write('reports/status.json', changed);
    assert.equal((await f.external()).accepted, false, String(change));
  }
  await f.write('reports/status.json', report);
  await f.write('reports/saved-status-project.mcad', 'substituted project'); assert.equal((await f.external()).accepted, false);
});

test('unit evidence binds converted readouts, unchanged physical properties and independently read STEP artifacts', async t => {
  const f = await fixture(t);
  const verifier = 'Synthetic unit report contract fixture; not an executed browser test';
  const dependencies = ['tests/fixtures/project-units.mjs', 'tests/fixtures/measurement-ui.mjs', 'tests/assembly-runtime/two-part-constrained.partmode.json',
    'src/static/studio-bom.js', 'src/static/studio-v5-runtime-document.js', 'src/static/studio-v5-inspection.js'];
  for (const dependency of dependencies) {
    await mkdir(path.dirname(path.join(f.root, dependency)), { recursive: true }); await f.write(dependency, 'synthetic unit oracle');
  }
  await f.write('scripts/offline-project-units-smoke.mjs', verifier);
  await f.write('scripts/formcad-project-units-native.py', 'synthetic independent unit verifier');
  const report = { schema: 'datumleaf.offline-project-units/v1', ok: true, htmlSha256: f.browser.html.sha256,
    environment: f.browser.environment, errors: [], networkRequests: [],
    verifier: { sha256: sha(verifier), dependencies: dependencies.map(path => ({ path, sha256: sha('synthetic unit oracle') })) },
    checks: { unknownUnitsRejected: { diagnostic: 'units must be mm or in', documentUnchanged: true } }, downloads: [], exports: [] };
  for (const [scope, volume, area, bodyVolumes] of [['part', 1600, 880, [1600]], ['assembly', 2944, 1632, [1600, 1344]]]) {
    const project = JSON.stringify({ units: 'in', scope });
    const step = 'Synthetic artifact bytes for validator unit test: SI_UNIT(.MILLI.,.METRE.) ' + scope;
    for (const [extension, contents] of [['mcad', project], ['step', step]]) {
      await f.write('reports/' + scope + '-inches.' + extension, contents);
      report.downloads.push({ path: scope + '-inches.' + extension, bytes: Buffer.byteLength(contents), sha256: sha(contents) });
    }
    report.exports.push({ scope, path: scope + '-inches.step', sha256: sha(step) });
    report.checks[scope] = { canonicalOnlyUnitsChanged: true, physicalGeometryUnchanged: true, densityMassAndBomUnchanged: true,
      undoRedo: true, freshContextReopen: true, exactProperties: { volumeMm3: volume, surfaceAreaMm2: area, massKg: volume * 7850e-9 },
      originalReadouts: { length: 'Unit length: 8.000 mm' }, inchReadouts: { length: 'Unit length: 0.314961 in' },
      physicalBodies: bodyVolumes.map(volume => ({ geometry: { volume, valid: true, brepValid: true } })),
      savedSha256: sha(project), stepSha256: sha(step) };
  }
  f.matrix.externalGates = [{ id: 'windows-chrome-offline-project-units' }, { id: 'independent-project-units-cad' }];
  f.inventory.reports = { 'windows-chrome-offline-project-units': { path: 'reports/units.json' },
    'independent-project-units-cad': { path: 'reports/units-native.json', sourceReport: 'reports/units.json' } };
  await f.write('reports/evidence.json', f.inventory); await f.write('reports/units.json', report);
  const native = { schema: 'datumleaf.project-units-native/v1', ok: true, htmlSha256: report.htmlSha256,
    verifier: { sha256: sha('synthetic independent unit verifier') }, environment: { cadquery: 'fixture', ocp: 'fixture' },
    sourceReport: { sha256: sha(await readFile(path.join(f.root, 'reports/units.json'))) }, checks: {} };
  for (const [scope, bodies] of [['part', [{ volumeMm3: 1600, boundsMm: [-10, -5, 0, 10, 5, 8] }]],
    ['assembly', [{ volumeMm3: 1600, boundsMm: [-10, -5, 0, 10, 5, 8] }, { volumeMm3: 1344, boundsMm: [22, -4, 0, 34, 4, 14] }]]]) {
    native.checks[scope] = { declaredUnits: 'mm', stepSha256: report.checks[scope].stepSha256, bodies };
  }
  await f.write('reports/units-native.json', native); assert.equal((await f.external()).accepted, true);
  for (const change of [
    r => { r.checks.part.physicalBodies[0].geometry.volume *= 25.4 ** 3; },
    r => { r.checks.assembly.densityMassAndBomUnchanged = false; },
    r => { r.checks.part.inchReadouts.length = 'Unit length: 8.000000 in'; },
    r => { r.checks.part.freshContextReopen = false; },
    r => { r.checks.unknownUnitsRejected.documentUnchanged = false; },
    r => { r.downloads[0].path = '../outside.mcad'; },
  ]) {
    const changed = structuredClone(report); change(changed); await f.write('reports/units.json', changed);
    assert.equal((await f.external()).accepted, false);
  }
  await f.write('reports/units.json', report);
  native.checks.assembly.bodies[1].boundsMm[0] *= 25.4;
  await f.write('reports/units-native.json', native); assert.equal((await f.external()).accepted, false);
  native.checks.assembly.bodies[1].boundsMm[0] = 22; await f.write('reports/units-native.json', native);
  await f.write('reports/part-inches.step', 'substituted export'); assert.equal((await f.external()).accepted, false);
});

test('model tree evidence requires bounded windows, exact identity, real navigation and Part search', async t => {
  const f = await fixture(t);
  const verifier = 'Synthetic model tree evidence contract; not an executed browser test';
  await f.write('scripts/offline-model-tree-smoke.mjs', verifier);
  const dependencies = [];
  for (const file of ['tests/fixtures/representative-scale.mjs', 'tests/assembly-runtime/two-part-constrained.partmode.json', 'src/static/studio-model-tree.js', 'src/static/studio-view-states.js']) {
    await mkdir(path.dirname(path.join(f.root, file)), { recursive: true });
    const content = 'synthetic source: ' + file;
    await f.write(file, content); dependencies.push({ path: file, sha256: sha(content) });
  }
  const window = { windowed: 'true', logicalRows: 1100, mountedRows: 24, minimumRowHeight: 28,
    viewportHeight: 560, capacity: 33, scrollHeight: 32000, scrollTop: 0 };
  const pose = { position: [37, 28, 91], target: [4, 3, -7], up: [0, 1, 0], projection: 'orthographic', orthographicHeight: 123.456, zoom: 1.25 };
  const framedCamera = { viewId: 'fit', bounds: [[-50000, -50000, 0], [50000, 50000, 1000]],
    viewMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -1000000, 1],
    projectionMatrix: [0.000005, 0, 0, 0, 0, 0.000005, 0, 0, 0, 0, -2 / 1999999, 0, 0, 0, -2000001 / 1999999, 1] };
  const framedCorners = [];
  for (const x of [-50000, 50000]) for (const y of [-50000, 50000]) for (const z of [0, 1000]) {
    framedCorners.push([x * 0.000005, z * 0.000005, (2 * y - 1) / 1999999]);
  }
  const report = { schema: 'datumleaf.offline-model-tree/v1', ok: true, htmlSha256: f.browser.html.sha256,
    environment: { ...f.browser.environment }, errors: [], networkRequests: [],
    verifier: { sha256: sha(verifier), dependencies }, checks: {
      firstOpenFraming: { camera: framedCamera, projectedCorners: framedCorners },
      viewportTools: { lenses: ['orthographic','perspective'], directions: [[0,0,1],[0,1,0],[1,0,0],[0.6,0.48,0.64]],
        filters: ['component','face','edge','vertex','body'], centered: [0,0], transparentOpacity: 0.24, boxSelected: 'body-base-block',
        originalTarget: [0,0,0], movedTarget: [1,2,0], beforeZoom: [30,30,30], afterZoom: [24,24,24] },
      initialWindow: { ...window, analyticVolumeChecks: 1000, allAnalyticVolumes: true, absentOffscreenRow: true },
      searchCollapsedAndExport: { bodyId: 'body-in-collapsed-root', runtimeOccurrenceId: 'nested-occurrence',
        selectedBodyId: 'body-in-collapsed-root', selectedOccurrenceId: 'nested-occurrence', collapsedRows: 1090,
        originalExpansionRestored: true, exportChoiceRetainedAcrossUnmount: true },
      keyboardAcrossWindows: { lastBodyId: 'body-last', previousBodyId: 'body-before-last',
        atEnd: { ...window, logicalRows: 1090, scrollTop: 30000 }, homeAndExpansion: true },
      bomReveal: { ...window, bodyId: 'body-first', runtimeOccurrenceId: 'occurrence-first' },
      viewportReveal: { ...window, bodyId: 'body-last-chamber', scrollTop: 29000 },
      selectionRetainsRows: { sameRow: true, mutations: 0 },
      assemblyDocumentUnchanged: { beforeHash: sha('canonical fixture'), afterHash: sha('canonical fixture') },
      partFeatureBodySketchDatumSearch: { queries: ['Base block extrude', 'Base block solid', 'Searchable maintenance profile', 'datum-base-x'], emptyAndClear: true },
      mobilePartSearch: { width: 390, height: 844, documentUnchanged: true,
        label: { text: 'Base corner X plane', width: 290, height: 14, panelWidth: 390 } },
      manualViewPreserved: { modeAtInput: 'rebuilding', beforeSettlement: pose, afterSettlement: pose, afterEdits: pose,
        visibilityRoundTrip: true, canonicalDocumentUnchanged: true },
      savedViewPreserved: { expected: pose, actual: pose, viewId: 'saved:saved-camera-control', freshContext: true },
    } };
  for (const [suffix, channel] of [['edge', 'msedge'], ['chrome', 'chrome']]) {
    const id = 'windows-' + suffix + '-offline-model-tree';
    f.matrix.externalGates = [{ id }]; f.inventory.reports = { [id]: { path: 'reports/model-tree.json' } };
    report.environment.browserChannel = channel;
    await f.write('reports/evidence.json', f.inventory); await f.write('reports/model-tree.json', report);
    assert.equal((await f.external()).accepted, true);
  }
  for (const change of [
    r => { r.checks.firstOpenFraming.projectedCorners[0][0] = 1.1; },
    r => { r.checks.firstOpenFraming.camera.bounds[1][0] += 1000; },
    r => { r.checks.manualViewPreserved.modeAtInput = 'idle'; },
    r => { r.checks.manualViewPreserved.afterSettlement = { ...r.checks.manualViewPreserved.afterSettlement, position: [0, 0, 500] }; },
    r => { r.checks.manualViewPreserved.afterEdits = { ...r.checks.manualViewPreserved.afterEdits, zoom: 2 }; },
    r => { r.checks.savedViewPreserved.actual = { ...r.checks.savedViewPreserved.actual, orthographicHeight: 100 }; },
    r => { r.checks.initialWindow.mountedRows = 1100; },
    r => { r.checks.viewportTools.directions.fill([0,0,1]); },
    r => { r.checks.viewportTools.afterZoom = r.checks.viewportTools.beforeZoom; },
    r => { r.checks.viewportTools.transparentOpacity = 1; },
    r => { r.checks.initialWindow.capacity = 1100; },
    r => { r.checks.initialWindow.absentOffscreenRow = false; },
    r => { r.checks.initialWindow.analyticVolumeChecks = 999; },
    r => { r.checks.initialWindow.allAnalyticVolumes = false; },
    r => { r.checks.searchCollapsedAndExport.selectedBodyId = 'another-body'; },
    r => { r.checks.searchCollapsedAndExport.originalExpansionRestored = false; },
    r => { r.checks.searchCollapsedAndExport.exportChoiceRetainedAcrossUnmount = false; },
    r => { r.checks.keyboardAcrossWindows.atEnd.scrollTop = 0; },
    r => { r.checks.keyboardAcrossWindows.homeAndExpansion = false; },
    r => { delete r.checks.bomReveal.runtimeOccurrenceId; },
    r => { r.checks.viewportReveal.bodyId = r.checks.bomReveal.bodyId; },
    r => { r.checks.selectionRetainsRows.mutations = 1; },
    r => { r.checks.assemblyDocumentUnchanged.afterHash = sha('changed document'); },
    r => { r.checks.partFeatureBodySketchDatumSearch.queries.pop(); },
    r => { r.checks.mobilePartSearch.width = 1920; },
    r => { r.checks.mobilePartSearch.label.width = 22; },
    r => { r.environment.browserChannel = 'msedge'; },
    r => { delete r.checks.viewportReveal; },
  ]) {
    const changed = structuredClone(report); change(changed); await f.write('reports/model-tree.json', changed);
    assert.equal((await f.external()).accepted, false);
  }
  await f.write('reports/model-tree.json', report);
  await f.write('src/static/studio-model-tree.js', 'changed model tree helper');
  assert.equal((await f.external()).accepted, false);
});

test('definition pool evidence requires actual nested targets, complete cancellation and exact retry', async t => {
  const f = await fixture(t);
  const verifier = 'Synthetic contract fixture; not an executed browser test';
  const dependency = 'tests/fixtures/representative-scale.mjs';
  await mkdir(path.join(f.root, 'tests/fixtures'), { recursive: true });
  await f.write('scripts/offline-definition-pool.mjs', verifier); await f.write(dependency, 'synthetic rich fixture');
  const report = { schema: 'datumleaf.offline-definition-pool/v1', ok: true, htmlSha256: f.browser.html.sha256,
    environment: { ...f.browser.environment, hardwareConcurrency: 8 }, errors: [], networkRequests: [],
    verifier: { sha256: sha(verifier), dependencies: [{ path: dependency, sha256: sha('synthetic rich fixture') }] },
    checks: {
      parentCancellation: { observedParentAndChildren: Array.from({ length: 5 }, (_, index) => ({ targetId: 'target-' + index, url: 'blob:embedded-kernel' })),
        nestedChildren: 4, remainingWorkerTargets: 0, noLateSettlementMs: 1500 },
      retry: { exactBodies: 50, allAnalyticVolumes: true, remainingWorkerTargets: 1, parentTargetId: 'retry-parent', canonicalHash: sha('actual fixture') },
      clearUndo: { remainingAfterClear: 0, priorWorker: 'before', undoWorker: 'after', documentRestored: true, exactBodies: 5 },
      projectReplacement: { oldParentRemoved: true, newExactBodies: 5, remainingWorkerTargets: 1, allAnalyticVolumes: true },
    } };
  f.matrix.externalGates = [{ id: 'windows-chrome-offline-definition-pool' }];
  f.inventory.reports = { 'windows-chrome-offline-definition-pool': { path: 'reports/pool.json' } };
  await f.write('reports/evidence.json', f.inventory); await f.write('reports/pool.json', report);
  assert.equal((await f.external()).accepted, true);
  for (const change of [
    r => { r.checks.parentCancellation.remainingWorkerTargets = 1; },
    r => { delete r.checks.parentCancellation.noLateSettlementMs; },
    r => { r.checks.parentCancellation.observedParentAndChildren[1].targetId = 'target-0'; },
    r => { r.checks.parentCancellation.observedParentAndChildren[1].url = 'https://external/worker.js'; },
    r => { r.checks.retry.allAnalyticVolumes = false; },
    r => { r.checks.projectReplacement.oldParentRemoved = false; },
    r => { r.checks.clearUndo.remainingAfterClear = 1; },
    r => { r.checks.clearUndo.undoWorker = r.checks.clearUndo.priorWorker; },
  ]) {
    const changed = structuredClone(report); change(changed); await f.write('reports/pool.json', changed);
    assert.equal((await f.external()).accepted, false);
  }
});

test('topology evidence refuses automatic ambiguity expansion, missing repair and stale fixture bytes', async t => {
  const f = await fixture(t);
  const verifier = 'Synthetic topology evidence contract; not an executed browser test';
  const dependency = 'tests/fixtures/topology-lifecycle.mjs';
  await mkdir(path.join(f.root, 'tests/fixtures'), { recursive: true });
  await f.write('scripts/offline-topology-smoke.mjs', verifier);
  await f.write(dependency, 'synthetic topology fixture');
  const report = { schema: 'datumleaf.offline-topology/v1', ok: true, htmlSha256: f.browser.html.sha256,
    environment: f.browser.environment, errors: [], networkRequests: [],
    verifier: { sha256: sha(verifier), dependencies: [{ path: dependency, sha256: sha('synthetic topology fixture') }] },
    checks: {
      holeLifecycle: { exactVolumeAndFilletAxisCheckedAtEveryStep: true },
      radiusOnlyEdit: {},
      freshContextReopen: { newBrowserContext: true, projectSha256: sha('saved fixture') },
      ambiguityDiagnostic: { code: 'TOPOLOGY_REFERENCE_AMBIGUOUS', noPublishedSolid: true },
      ambiguousPicker: { actualCandidateCount: 2, candidateStableIds: ['first', 'second'], preselectedCount: '0 picked',
        applyWithoutReselect: { rejected: true, documentUnchanged: true } },
      explicitReselect: { genuineCanvasClicks: 3, selectionCounts: [1, 2, 1], explicitMultipleEdgesAllowed: true,
        validSingleSolid: true, persistedReference: { name: 'chosen edge' }, exactVolumeMm3: 2.4 },
    } };
  f.matrix.externalGates = [{ id: 'windows-chrome-offline-topology' }];
  f.inventory.reports = { 'windows-chrome-offline-topology': { path: 'reports/topology.json' } };
  await f.write('reports/evidence.json', f.inventory); await f.write('reports/topology.json', report);
  assert.equal((await f.external()).accepted, true);
  for (const change of [
    r => { r.checks.holeLifecycle.exactVolumeAndFilletAxisCheckedAtEveryStep = false; },
    r => { r.checks.ambiguousPicker.preselectedCount = '2 picked'; },
    r => { r.checks.ambiguousPicker.candidateStableIds = ['same', 'same']; },
    r => { r.checks.ambiguousPicker.applyWithoutReselect.documentUnchanged = false; },
    r => { r.checks.explicitReselect.genuineCanvasClicks = 0; },
    r => { delete r.checks.explicitReselect; },
    r => { r.environment.browserChannel = 'msedge'; },
  ]) {
    const changed = structuredClone(report); change(changed); await f.write('reports/topology.json', changed);
    assert.equal((await f.external()).accepted, false);
  }
  await f.write('reports/topology.json', report); await f.write(dependency, 'changed topology fixture');
  assert.equal((await f.external()).accepted, false);
});

test('native import cancellation evidence binds actual source, preserved download, history and delayed replies', async t => {
  const f = await fixture(t);
  const verifier = 'synthetic import report contract; not an executed browser test';
  await f.write('scripts/offline-import-lifecycle.mjs', verifier);
  const dependencies = [];
  for (const file of ['tests/fixtures/representative-scale.mjs', 'tests/fixtures/step-xcaf/ap214-mm.step', 'tests/fixtures/iges/solid-mm.igs', 'tests/assembly-runtime/two-part-constrained.partmode.json']) {
    await mkdir(path.dirname(path.join(f.root, file)), { recursive: true });
    await f.write(file, 'fixture: ' + file); dependencies.push({ path: file, sha256: sha('fixture: ' + file) });
  }
  const project = canonicalStudioV5Project(createEmptyStudioV5RuntimePartProject({ projectId: 'preserved-project', name: 'Existing file', units: 'mm' }));
  const saved = JSON.stringify(project), projectHash = studioV5CanonicalHash(project);
  const report = { schema: 'datumleaf.offline-import-lifecycle/v1', ok: true, htmlSha256: f.browser.html.sha256,
    environment: f.browser.environment, errors: [], networkRequests: [],
    verifier: { sha256: sha(verifier), dependencies }, checks: {} };
  for (const [format, dependency] of [['step', dependencies[1]], ['iges', dependencies[2]]]) {
    const pending = { terminalReceived: true, requestKind: 'import-' + format + '-v5',
      receipt: { kind: 'import-result', sourceFormat: format, sourceSha256: dependency.sha256, partCount: 1, bodyCount: 1 },
      liveTarget: { projectId: project.projectId, documentHash: projectHash } };
    report.checks[format + 'Cancel'] = { input: 'ordinary file picker and Cancel pointer', nativeTerminal: pending,
      ownsCancelCenter: true, delayMs: 5000, staleWindowMs: 5500, undoDepth: 1, documentAndHistoryPreserved: true,
      geometryPreserved: true, noAutomaticRestart: true, existingDocumentHash: projectHash,
      saved: { file: format + '-cancelled.mcad', bytes: Buffer.byteLength(saved), sha256: sha(saved) },
      explicitRetry: { exactBodyCount: 10, independentVolumes: Array(10).fill(10), generationAdvanced: true } };
    for (const [reason, deadlineMs] of [['Idle', 90_000], ['Total', 900_000]]) {
      report.checks[format + reason + 'Timeout'] = {
        nativeTerminal: pending, deadlineMs, injection: 'active-watchdog-callback', staleWindowMs: 5500,
        existingDocumentHash: projectHash, historyAndGeometryPreserved: true, noAutomaticRestart: true,
        explicitRetryVolumes: Array(10).fill(10),
      };
    }
    report.checks[format + 'Replacement'] = { nativeTerminal: pending, oldWorkerTerminated: true,
      newerProjectPreserved: true, staleWindowMs: 5500, newerProjectId: 'newer-project', newerDocumentHash: sha('newer') };
    await f.write('reports/' + format + '-cancelled.mcad', saved);
  }
  const recovery = JSON.stringify({ assemblyDefinitions: [{
    occurrences: [{ id: 'occurrence-moving', baseTransform: [1,0,0,0,0,1,0,0,0,0,1,0,7,-4,100000,1] }],
    mates: [{ id: 'mate-corner-z', kind: 'distance', value: 0 }],
  }] });
  await f.write('reports/solver-recovery.mcad', recovery);
  report.checks.solverFailure = { inputTransformPreserved: true, savedSha256: sha(recovery),
    diagnostic: { code: 'ASSEMBLY_CONVERGENCE_FAILED', reason: 'iteration-limit', solutionAccepted: false,
      iterations: 60, iterationLimit: 60, residual: 93000 } };
  f.matrix.externalGates = [{ id: 'windows-chrome-offline-import-lifecycle' }];
  f.inventory.reports = { 'windows-chrome-offline-import-lifecycle': { path: 'reports/import.json' } };
  await f.write('reports/evidence.json', f.inventory); await f.write('reports/import.json', report);
  assert.equal((await f.external()).accepted, true);
  for (const change of [
    r => { r.checks.stepCancel.nativeTerminal.terminalReceived = false; },
    r => { r.checks.stepCancel.nativeTerminal.receipt.sourceSha256 = sha('wrong'); },
    r => { r.checks.igesCancel.nativeTerminal.requestKind = 'rebuild'; },
    r => { r.checks.stepCancel.ownsCancelCenter = false; },
    r => { r.checks.stepCancel.staleWindowMs = 1000; },
    r => { delete r.checks.stepIdleTimeout; },
    r => { r.checks.solverFailure.diagnostic.solutionAccepted = true; },
    r => { r.checks.solverFailure.savedSha256 = sha('other'); },
    r => { r.checks.igesTotalTimeout.deadlineMs = 90000; },
    r => { r.checks.igesIdleTimeout.noAutomaticRestart = false; },
    r => { r.checks.stepTotalTimeout.explicitRetryVolumes[0] = 1; },
    r => { r.checks.igesCancel.undoDepth = 0; },
    r => { r.checks.stepCancel.explicitRetry.exactBodyCount = 9; },
    r => { r.checks.igesReplacement.newerProjectId = project.projectId; },
    r => { r.checks.igesReplacement.oldWorkerTerminated = false; },
    r => { r.checks.stepCancel.saved.sha256 = sha('substitute'); },
  ]) {
    const changed = structuredClone(report); change(changed); await f.write('reports/import.json', changed);
    assert.equal((await f.external()).accepted, false);
  }
  await f.write('reports/import.json', report);
  await f.write('reports/step-cancelled.mcad', '{}');
  assert.equal((await f.external()).accepted, false);
});

test('Python reader execution does not change source identity, while reader edits do', async t => {
  const f = await fixture(t);
  const original = await fingerprintInputs(f.root);
  await mkdir(path.join(f.root, 'scripts/__pycache__'));
  await writeFile(path.join(f.root, 'scripts/__pycache__/formcad-independent-cad.cpython-312.pyc'), 'generated bytecode');
  assert.deepEqual(await fingerprintInputs(f.root), original);
  await writeFile(path.join(f.root, 'scripts/formcad-independent-cad.py'), '# changed native verifier');
  assert.notEqual((await fingerprintInputs(f.root)).digest, original.digest);
});

async function equipmentArtifactFixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'datumleaf-equipment-artifacts-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'scripts'));
  await mkdir(path.join(root, 'reports'));
  const verifier = '# Synthetic artifact-contract fixture; not an executed inspection.';
  await writeFile(path.join(root, 'scripts/formcad-inspect-equipment-output.py'), verifier);
  const child = { schema: 'datumleaf.equipment-output-inspection/v1', ok: true,
    verifier: { sha256: sha(verifier) } };
  for (const [key, file, bytes] of [['svg', 'drawing.svg', '<svg/>'], ['csv', 'bom.csv', 'PN,Quantity\nPN-1,2\n'],
    ['native', 'native.json', '{"fixture":"native"}'], ['projection', 'projection.json', '{"fixture":"layout"}']]) {
    await writeFile(path.join(root, 'reports', file), bytes);
    child[key] = { file, bytes: Buffer.byteLength(bytes), sha256: sha(bytes) };
  }
  const childBytes = JSON.stringify(child);
  await writeFile(path.join(root, 'reports/inspection.json'), childBytes);
  const report = { checks: { drawingAndBom: { outputInspection: { file: 'inspection.json', sha256: sha(childBytes), result: child } } } };
  return { root, report, child, check: () => equipmentOutputArtifactErrors(root, report, 'reports') };
}

test('equipment artifact contract reads all actual files, not only claimed hashes', async t => {
  const f = await equipmentArtifactFixture(t);
  assert.deepEqual(await f.check(), []);
});

for (const key of ['svg', 'csv', 'native', 'projection']) {
  test('equipment gate rejects substituted ' + key + ' bytes with the same claimed passed report', async t => {
    const f = await equipmentArtifactFixture(t);
    await writeFile(path.join(f.root, 'reports', f.child[key].file), 'substituted bytes');
    assert.match((await f.check()).join('\n'), /actual.*bytes differ/);
  });
}

test('equipment gate rejects replaced or missing independent reports and stale verifier source', async t => {
  const f = await equipmentArtifactFixture(t);
  await writeFile(path.join(f.root, 'scripts/formcad-inspect-equipment-output.py'), '# changed verifier');
  assert.match((await f.check()).join('\n'), /verifier/);
  await writeFile(path.join(f.root, 'reports/inspection.json'), '{"ok":true}');
  assert.match((await f.check()).join('\n'), /was replaced/);
  await rm(path.join(f.root, 'reports/inspection.json'));
  assert((await f.check()).length > 0);
});

test('equipment gate rejects an inspection filename escaping its artifact directory', async t => {
  const f = await equipmentArtifactFixture(t);
  f.report.checks.drawingAndBom.outputInspection.file = '../inspection.json';
  assert.match((await f.check()).join('\n'), /local filename/);
});

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'datumleaf-evidence-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const directory of ['src/static', 'scripts', 'tests', 'dist', 'reports']) await mkdir(path.join(root, directory), { recursive: true });
  const write = async (file, value) => writeFile(path.join(root, file), typeof value === 'string' ? value : JSON.stringify(value));
  await write('src/page.html', '<html>fixture</html>');
  await write('src/static/style.css', 'body { color: black }');
  await write('src/static/icon.svg', '<svg/>');
  await write('src/static/kernel.wasm', 'fixture wasm');
  await write('scripts/offline-browser-smoke.mjs', 'fixture verifier');
  await write('scripts/host-identity.mjs', 'fixture hardware identity verifier');
  await write('scripts/formcad-independent-cad.py', '# fixture native verifier');
  await write('scripts/build-offline.mjs', '// fixture builder');
  await write('package.json', { name: 'fixture' });
  await write('package-lock.json', { lockfileVersion: 3 });
  await write('tsconfig.json', {});
  await write('LICENSE', 'fixture license');
  const artifactText = '<html>fixture release</html>';
  await write('dist/Datumleaf.html', artifactText);
  const matrix = { schema: 'formcad.acceptance/v1', deliveryStatus: 'complete',
    requirements: [{ id: 'F01', implementationStatus: 'complete' }],
    scenarios: [{ id: 'T14', coverageStatus: 'complete' }],
    testRegistry: [{ id: 'fixture-regression' }],
    externalGates: [{ id: 'windows-chrome-offline', status: 'verified' }] };
  const browser = { schema: 'formcad.offline-browser/v1', ok: true,
    verifier: { sha256: sha('fixture verifier'),
      dependencies: [{ path: 'scripts/host-identity.mjs', sha256: sha('fixture hardware identity verifier') }] },
    environment: { platform: 'win32', browserChannel: 'chrome', browser: '159',
      browserExecutable: 'C:/Chrome/chrome.exe', userAgent: 'fixture Chrome',
      protocol: 'file:', freshContext: true, browserContextOffline: true },
    html: { sha256: sha(artifactText) }, checks: Object.fromEntries(browserChecks.map(key => [key, {}])),
    pageErrors: [], consoleErrors: [], networkRequests: [] };
  const saved = JSON.stringify({ schemaVersion: 5, name: 'plate' });
  await write('reports/offline-roundtrip.mcad', saved);
  await write('reports/offline-backup.mcad', saved);
  browser.checks.projectBackup = { sha256: sha(saved), originalUnchanged: true, freshContextReopen: true, exactGeometryPreserved: true };
  browser.checks.stepDownload.sha256 = sha('fixture STEP');
  const inventory = { schema: 'formcad.external-evidence/v1', reports: {
    'windows-chrome-offline': { path: 'reports/browser.json' } } };
  await write('tests/formcad-acceptance.json', matrix);
  await write('reports/browser.json', browser);
  await write('reports/evidence.json', inventory);
  const refresh = async () => {
    await write('tests/formcad-acceptance.json', matrix);
    const fingerprint = await fingerprintInputs(root);
    const artifact = await htmlArtifact(root);
    await write('dist/offline-build.json', { ...artifact, inputFingerprint: fingerprint });
    const regression = { schema: 'formcad.regression-run/v1', regressionStatus: 'passed',
      revision: { inputsStable: true, initialInputs: fingerprint, finalInputs: fingerprint },
      acceptanceMatrixSha256: sha(await readFile(path.join(root, 'tests/formcad-acceptance.json'))),
      artifactAtStart: artifact, artifactAtEnd: artifact, results: [{ id: 'fixture-regression', status: 'passed' }] };
    await write('reports/regression.json', regression);
  };
  await refresh();
  const external = () => validateExternalEvidence(root, matrix, 'reports/evidence.json', sha(artifactText));
  const release = () => checkRelease(root, ['reports/regression.json'], 'reports/evidence.json');
  return { root, write, matrix, browser, inventory, external, release, refresh };
}

test('a current fixture report passes while a manually verified status alone cannot', async t => {
  const f = await fixture(t);
  assert.equal((await f.external()).accepted, true);
  await f.write('reports/evidence.json', { schema: 'formcad.external-evidence/v1', reports: {} });
  const result = await f.external();
  assert.equal(result.accepted, false);
  assert.match(result.results[0].reasons.join(), /path is required/);
});

for (const [name, change, reason] of [
  ['stale HTML', report => { report.html.sha256 = '0'.repeat(64); }, /HTML/],
  ['wrong platform', report => { report.environment.platform = 'linux'; }, /operating system/],
  ['wrong browser', report => { report.environment.browserChannel = 'msedge'; }, /browser channel/],
  ['missing browser identity', report => { delete report.environment.userAgent; }, /user agent/],
  ['old verifier', report => { report.verifier.sha256 = '0'.repeat(64); }, /verifier/],
  ['HTTP activity', report => { report.networkRequests.push('https://example.invalid/'); }, /networkRequests/],
  ['missing checks', report => { delete report.checks.stepRoundTrip; }, /Missing check/],
  ['missing backup reopen', report => { report.checks.projectBackup.freshContextReopen = false; }, /Project backup/],
  ['missing file-safety evidence', report => { delete report.checks.editDuringFileRead; }, /Missing check/],
  ['failed report', report => { report.ok = false; }, /did not pass/],
]) {
  test('rejects ' + name + ' despite verified status', async t => {
    const f = await fixture(t);
    change(f.browser);
    await f.write('reports/browser.json', f.browser);
    const result = await f.external();
    assert.equal(result.accepted, false);
    assert.match(result.results[0].reasons.join(), reason);
  });
}

test('compares the actual backup with the original even when both files are replaced', async t => {
  const f = await fixture(t);
  await f.write('reports/offline-backup.mcad', 'wrong copy');
  assert.match((await f.external()).results[0].reasons.join(), /Project backup/);
  await f.write('reports/offline-roundtrip.mcad', 'wrong copy');
  assert.match((await f.external()).results[0].reasons.join(), /Project backup/);
});

test('rejects a report path outside the repository', async t => {
  const f = await fixture(t);
  f.inventory.reports['windows-chrome-offline'].path = '../outside.json';
  await f.write('reports/evidence.json', f.inventory);
  const result = await f.external();
  assert.equal(result.accepted, false);
  assert.match(result.results[0].reasons.join(), /inside the repository/);
});

test('lightweight release evidence requires separate exact authority and the actual saved project', async t => {
  const f = await fixture(t);
  await mkdir(path.join(f.root, 'tests/fixtures'), { recursive: true });
  const verifier = 'synthetic lightweight report contract; not an executed browser run';
  await f.write('scripts/offline-lightweight-project.mjs', verifier);
  const dependencies = [];
  for (const file of ['tests/fixtures/representative-scale.mjs', 'src/static/studio-project-file.js', 'src/static/studio-lightweight-preview.js']) {
    await f.write(file, 'fixture: ' + file);
    dependencies.push({ path: file, sha256: sha('fixture: ' + file) });
  }
  const saved = '{"fixture":"saved preview"}';
  const longSaved = '{"fixture":"saved long-name preview"}';
  await f.write('reports/saved-preview.mcad', saved);
  await f.write('reports/long-body-name-preview.mcad', longSaved);
  const controlLayout = (width, height) => ({ viewport: { width, height }, enabled: true, sameFlowHost: true,
    overlapArea: 0, horizontalOverflow: 0, targets: Array.from({ length: 5 }, () => ({ ownPointerTarget: true })),
    button: { x: 10, y: height - 50, width: 150, height: 30, right: 160, bottom: height - 20 },
    workspace: { x: 0, y: 100, right: width, bottom: height } });
  const report = { schema: 'datumleaf.offline-lightweight-project/v1', ok: true,
    htmlSha256: f.browser.html.sha256, environment: f.browser.environment, errors: [], networkRequests: [],
    verifier: { sha256: sha(verifier), dependencies }, checks: {
      actualSavedPreview: { bytes: Buffer.byteLength(saved), sha256: sha(saved), sourceTemplates: 5, runtimeBodies: 10, canonicalHashUnchanged: true, independentExactVolumes: 10 },
      sameTabExactToPreview: { priorTopologyCount: 100, actualTeardown: { topologyEntries: 0, selectionOverlays: 0, sectionCapObjects: 0, exactBodyMeshes: 0, exactEdgeLines: 0 } },
      staleRestartRefused: { actualWorkerFailureScheduled: true, staleTimerWindowMs: 5500, noNativeStartup: true, previewPreserved: true },
      freshOfflineLightweightOpen: { noKernelStarted: true, noExactBodiesOrTopology: true, appliedRevisionUnchanged: true, canonicalHashUnchanged: true },
      visiblePreviewAndPointer: { input: 'real pointer click', noExactPromotion: true, compactSaveIconVisible: true, selectedBodyId: 'visible-body',
        renderedHit: { bodyId: 'visible-body', partId: 'visible-part', occurrencePath: ['module', 'part-occurrence'], ndc: [0.1, -0.2, 0.9], pixel: [128, 130, 140, 255], background: [0, 0, 0, 255], difference: 140 } },
      samePageWebGlLifetime: { cycles: 20, baseline: { geometries: 4, textures: 0 }, actualRenderedWebGlResources: true,
        nativeWorkerCyclesClaim: false, GPUByteBudgetClaim: false, noRetainedPreviewGeometry: true,
        samples: Array.from({ length: 20 }, (_, index) => ({ cycle: index + 1,
          opened: { geometries: 9, textures: 0, workerActive: false, topologyEntries: 0 },
          cleared: { geometries: 4, textures: 0, workerActive: false, topologyEntries: 0 } })) },
      selectedPartHydration: { input: 'real surface pointer and Load selected part button', partId: 'visible-part', occurrencePath: ['module', 'part-occurrence'],
        actualLocalVolumeMm3: 100, expectedLocalVolumeMm3: 100, nativeMemory: { retainedShapeEntries: 0, retainedHydratedVariants: 1 },
        onlySelectedDefinitionEvaluated: true, fullDocumentStillPreview: true, globalTopologyEmpty: true, appliedRevisionUnchanged: true, canonicalHashUnchanged: true },
      scopedAuthorityInvalidatedByReopen: { sameCanonicalHash: true, nativeWorkerTerminated: true, noRetainedScope: true, noGlobalExactPromotion: true },
      scopedInFlightCancel: { phase: 'real native terminal received; host delivery pending', nativeTerminalObserved: true,
        progress: { phase: 'definitions', sequence: 4, completed: 1, total: 1 }, delayedDeliveryMs: 5000, staleWindowMs: 5500,
        workerTerminated: true, noPublishedScope: true, documentPreserved: true, appliedRevisionUnchanged: true, noAutomaticRestart: true },
      scopedDelayedReopen: { nativeTerminalObserved: true, delayedDeliveryMs: 5000, staleWindowMs: 5500,
        sameCanonicalHash: true, newerRevisionPreserved: true, nativeWorkerTerminated: true, noLateScopePromotion: true, noPendingOperation: true, currentStatusPreserved: true },
      cancelControlsReachable: { input: 'ordinary pointer click', nativeTerminalObserved: true,
        desktop: controlLayout(1440, 1000), narrow: controlLayout(640, 900), persistedBodyNameLength: 200,
        persistedNameVisible: true, longNameProject: { filename: 'long-body-name-preview.mcad', bytes: Buffer.byteLength(longSaved), sha256: sha(longSaved) },
        noForcedClick: true, narrowCancellationTerminatedWorker: true, documentPreserved: true, noPublishedScope: true },
      cancelExactUpgrade: { previewPreserved: true, documentPreserved: true, noFalseExactSettlement: true, noAutomaticRestart: true },
      exactUpgrade: { independentVolumeOracles: 10, exactBodies: 10, previewReleased: true },
      existingExactSettlementBarrier: { nativeUpgradeRequired: true, selectedScopeInsufficientForGlobalBarrier: true, exactGeometry: true },
      invalidInputs: { staleCacheDiscardedAndExactRebuilt: true, invalidCanonicalRejectedBeforeMutation: true },
      normalizedCacheDiscard: { editableProjectActivated: true, activeBodyReconciled: true, stalePreviewDiscarded: true, exactBodyCount: 10 },
    } };
  f.matrix.externalGates.push({ id: 'windows-chrome-offline-lightweight' });
  f.inventory.reports['windows-chrome-offline-lightweight'] = { path: 'reports/lightweight.json' };
  await f.write('reports/evidence.json', f.inventory);
  await f.write('reports/lightweight.json', report);
  assert.equal((await f.external()).accepted, true);
  for (const [group, field] of [
    ['freshOfflineLightweightOpen', 'appliedRevisionUnchanged'], ['freshOfflineLightweightOpen', 'noExactBodiesOrTopology'],
    ['cancelExactUpgrade', 'noFalseExactSettlement'], ['exactUpgrade', 'independentVolumeOracles'],
    ['existingExactSettlementBarrier', 'nativeUpgradeRequired'], ['invalidInputs', 'invalidCanonicalRejectedBeforeMutation'],
  ]) {
    const changed = structuredClone(report); changed.checks[group][field] = false;
    await f.write('reports/lightweight.json', changed);
    const result = await f.external();
    assert.equal(result.accepted, false, group + '.' + field);
    assert.match(result.results.at(-1).reasons.join(), /separate from verified exact geometry/);
  }
  for (const change of [
    value => { value.checks.sameTabExactToPreview.actualTeardown.topologyEntries = 4; },
    value => { value.checks.staleRestartRefused.noNativeStartup = false; },
    value => { value.checks.normalizedCacheDiscard.editableProjectActivated = false; },
  ]) {
    const changed = structuredClone(report); change(changed);
    await f.write('reports/lightweight.json', changed);
    const result = await f.external();
    assert.equal(result.accepted, false);
    assert.match(result.results.at(-1).reasons.join(), /topology teardown, stale restart refusal/);
  }
  for (const [change, message] of [
    [value => { value.checks.visiblePreviewAndPointer.renderedHit.ndc[2] = 1.1; }, /visible framebuffer pixel/],
    [value => { value.checks.visiblePreviewAndPointer.renderedHit.pixel = [0, 0, 0, 255]; }, /visible framebuffer pixel/],
    [value => { value.checks.visiblePreviewAndPointer.selectedBodyId = 'different-body'; }, /actual pointer/],
    [value => { value.checks.samePageWebGlLifetime.samples[19].cleared.geometries += 1; }, /WebGL preview cycles/],
    [value => { value.checks.samePageWebGlLifetime.samples.pop(); }, /WebGL preview cycles/],
    [value => { value.checks.samePageWebGlLifetime.nativeWorkerCyclesClaim = true; }, /WebGL preview cycles/],
    [value => { value.checks.selectedPartHydration.nativeMemory.retainedShapeEntries = 5; }, /remain scoped/],
    [value => { value.checks.selectedPartHydration.actualLocalVolumeMm3 = 99; }, /remain scoped/],
    [value => { delete value.checks.selectedPartHydration.partId; delete value.checks.visiblePreviewAndPointer.renderedHit.partId; }, /remain scoped/],
    [value => { value.checks.selectedPartHydration.occurrencePath = ['another-module', 'part-occurrence']; }, /remain scoped/],
    [value => { delete value.checks.selectedPartHydration.occurrencePath; delete value.checks.visiblePreviewAndPointer.renderedHit.occurrencePath; }, /remain scoped/],
    [value => { value.checks.scopedAuthorityInvalidatedByReopen.nativeWorkerTerminated = false; }, /remain scoped/],
    [value => { value.checks.existingExactSettlementBarrier.selectedScopeInsufficientForGlobalBarrier = false; }, /remain scoped/],
    [value => { value.checks.scopedInFlightCancel.nativeTerminalObserved = false; }, /pending native scoped reply/],
    [value => { value.checks.scopedInFlightCancel.noAutomaticRestart = false; }, /pending native scoped reply/],
    [value => { value.checks.scopedInFlightCancel.progress = {}; }, /pending native scoped reply/],
    [value => { value.checks.scopedInFlightCancel.progress = { phase: 'not-a-native-phase', completed: -1, total: 0, sequence: -1 }; }, /pending native scoped reply/],
    [value => { value.checks.scopedInFlightCancel.progress.completed = 2; }, /pending native scoped reply/],
    [value => { value.checks.scopedDelayedReopen.staleWindowMs = 1000; }, /pending native scoped reply/],
    [value => { value.checks.scopedDelayedReopen.noLateScopePromotion = false; }, /pending native scoped reply/],
    [value => { value.checks.cancelControlsReachable.narrow.overlapArea = 100; }, /cancellation controls must remain reachable/],
    [value => { value.checks.cancelControlsReachable.narrow.targets[2].ownPointerTarget = false; }, /cancellation controls must remain reachable/],
    [value => { value.checks.cancelControlsReachable.narrow.button.right = 700; }, /cancellation controls must remain reachable/],
    [value => { value.checks.cancelControlsReachable.noForcedClick = false; }, /cancellation controls must remain reachable/],
  ]) {
    const changed = structuredClone(report); change(changed);
    await f.write('reports/lightweight.json', changed);
    const result = await f.external();
    assert.equal(result.accepted, false);
    assert.match(result.results.at(-1).reasons.join(), message);
  }
  await f.write('reports/lightweight.json', report);
  await f.write('reports/long-body-name-preview.mcad', 'substituted long-name file');
  assert.match((await f.external()).results.at(-1).reasons.join(), /saved long-name preview differs/);
  await f.write('reports/long-body-name-preview.mcad', longSaved);
  await f.write('reports/saved-preview.mcad', 'substituted file');
  assert.match((await f.external()).results.at(-1).reasons.join(), /saved lightweight project bytes differ/);
});

test('native CAD evidence must link to the exact STEP exported by this HTML', async t => {
  const f = await fixture(t);
  f.matrix.externalGates.push({ id: 'independent-step-cad', status: 'verified' });
  f.inventory.reports['independent-step-cad'] = { path: 'reports/native.json', sourceReport: 'reports/browser.json' };
  const native = { schema: 'formcad.independent-cad/v1', ok: true, verifier: { sha256: sha('# fixture native verifier') },
    environment: { cadquery: 'fixture', nativeOCP: 'fixture' }, sourceStep: { sha256: sha('fixture STEP') },
    checks: { independentPlateReadback: { valid: true, solidCount: 1 } } };
  await f.write('reports/evidence.json', f.inventory);
  await f.write('reports/native.json', native);
  assert.equal((await f.external()).accepted, true);
  native.sourceStep.sha256 = sha('different STEP');
  await f.write('reports/native.json', native);
  const result = await f.external();
  assert.equal(result.accepted, false);
  assert.match(result.results[1].reasons.join(), /not linked/);
});

test('native IGES evidence binds all four exported files and the complete browser report', async t => {
  const f = await fixture(t);
  await f.write('scripts/offline-iges-smoke.mjs', 'fixture IGES browser verifier');
  await f.write('scripts/formcad-iges-native.py', '# fixture IGES native verifier');
  const ids = ['solid-mm', 'solid-inch', 'open-face-mm', 'mixed-mm'];
  const browser = { schema: 'formcad.offline-iges/v1', ok: true, environment: f.browser.environment,
    verifier: { sha256: sha('fixture IGES browser verifier') }, htmlSha256: f.browser.html.sha256,
    checks: Object.fromEntries([...ids, 'refusals'].map(id => [id, {}])), errors: [], networkRequests: [],
    exports: ids.map(id => ({ id, file: { sha256: sha(id + ' IGES bytes') } })) };
  await f.write('reports/iges-browser.json', browser);
  const native = { schema: 'formcad.iges-native/v1', ok: true, stage: 'readback',
    verifier: { sha256: sha('# fixture IGES native verifier') }, environment: { cadquery: 'fixture', nativeOCP: 'fixture' },
    htmlSha256: browser.htmlSha256, browserReport: { sha256: sha(await readFile(path.join(f.root, 'reports/iges-browser.json'))) },
    checks: Object.fromEntries(browser.exports.map(entry => [entry.id, { file: entry.file, nativeGeometry: Array.from({ length: entry.id === 'mixed-mm' ? 2 : 1 }, () => ({})) }])) };
  f.matrix.externalGates.push({ id: 'independent-iges-cad' });
  f.inventory.reports['independent-iges-cad'] = { path: 'reports/iges-native.json', sourceReport: 'reports/iges-browser.json' };
  await f.write('reports/evidence.json', f.inventory); await f.write('reports/iges-native.json', native);
  assert.equal((await f.external()).accepted, true);
  const original = native.checks['solid-inch'].file;
  native.checks['solid-inch'].file = { sha256: sha('substituted file') }; await f.write('reports/iges-native.json', native);
  assert.equal((await f.external()).accepted, false);
  native.checks['solid-inch'].file = original; native.browserReport.sha256 = sha('different browser report'); await f.write('reports/iges-native.json', native);
  assert.equal((await f.external()).accepted, false);
});

test('planar rotation native readback binds all three angles to the actual browser exports', async t => {
  const f = await fixture(t);
  await mkdir(path.join(f.root, 'tests/fixtures'), { recursive: true });
  await f.write('tests/fixtures/external-boss-plate.step', 'fixture plate');
  await f.write('scripts/offline-planar-face-smoke.mjs', 'fixture planar browser verifier');
  await f.write('scripts/formcad-planar-face-native.py', '# fixture planar native verifier');
  const exports = [['positive-five.step', 5], ['edited-ten.step', 10], ['negative-five.step', -5]]
    .map(([filename, angle]) => ({ filename, angle, sha256: sha(filename) }));
  const checks = Object.fromEntries(['importedGeometry', 'cancelPreservesProject', 'invalidAngle', 'positiveFive', 'editedTen', 'negativeFive', 'undoRedo', 'freshContextReopen', 'browserStepReadback', 'savedArtifacts'].map(name => [name, {}]));
  checks.cancelPreservesProject.activeDocumentUnchanged = true; checks.invalidAngle.activeDocumentUnchanged = true;
  const browser = { schema: 'datumleaf.offline-planar-face/v1', ok: true, htmlSha256: f.browser.html.sha256,
    environment: f.browser.environment, verifier: { sha256: sha('fixture planar browser verifier'),
      dependencies: [{ path: 'tests/fixtures/external-boss-plate.step', sha256: sha('fixture plate') }] },
    checks, exports, errors: [], networkRequests: [] };
  await f.write('reports/planar-browser.json', browser);
  const native = { schema: 'datumleaf.planar-face-native/v1', ok: true, htmlSha256: browser.htmlSha256,
    verifier: { sha256: sha('# fixture planar native verifier') }, environment: { cadquery: 'fixture', nativeOCP: 'fixture' },
    sourceReport: { sha256: sha(await readFile(path.join(f.root, 'reports/planar-browser.json'))) },
    checks: Object.fromEntries(exports.map(file => [file.filename, { ...file, validSolid: true, rotatedPlane: { normal: [1, 0, 0] } }])) };
  f.matrix.externalGates.push({ id: 'independent-planar-face-cad' });
  f.inventory.reports['independent-planar-face-cad'] = { path: 'reports/planar-native.json', sourceReport: 'reports/planar-browser.json' };
  await f.write('reports/evidence.json', f.inventory); await f.write('reports/planar-native.json', native);
  assert.equal((await f.external()).accepted, true);
  native.checks['negative-five.step'].angle = 5; await f.write('reports/planar-native.json', native);
  assert.equal((await f.external()).accepted, false);
  native.checks['negative-five.step'].angle = -5; native.checks['edited-ten.step'].sha256 = sha('substituted STEP');
  await f.write('reports/planar-native.json', native); assert.equal((await f.external()).accepted, false);
  native.checks['edited-ten.step'].sha256 = sha('edited-ten.step'); native.sourceReport.sha256 = sha('another browser report');
  await f.write('reports/planar-native.json', native); assert.equal((await f.external()).accepted, false);
});

test('external-hole evidence requires current fixtures, persistent linkage and actual saved-file identity', async t => {
  const f = await fixture(t);
  await mkdir(path.join(f.root, 'tests/fixtures'), { recursive: true });
  await f.write('tests/fixtures/external-hole-project.mjs', 'fixture linked holes');
  await f.write('scripts/offline-external-hole-smoke.mjs', 'fixture hole browser verifier');
  const browser = { schema: 'datumleaf.offline-external-holes/v1', ok: true, htmlSha256: f.browser.html.sha256,
    environment: f.browser.environment, verifier: { sha256: sha('fixture hole browser verifier'),
      dependencies: [{ path: 'tests/fixtures/external-hole-project.mjs', sha256: sha('fixture linked holes') }] },
    checks: { uiProjectionAndCut: { referencesOnlyPersisted: true }, sourceEditAndAtomicFailure: { invalidPlaneRejectedBeforeMutation: true },
      freshOfflineReopen: { sourceChangeAfterReopen: true, projectSha256: sha('downloaded project') }, detach: { sourceEditNoLongerChangesTarget: true } },
    errors: [], networkRequests: [] };
  f.matrix.externalGates.push({ id: 'windows-chrome-offline-external-holes' });
  f.inventory.reports['windows-chrome-offline-external-holes'] = { path: 'reports/holes.json' };
  await f.write('reports/evidence.json', f.inventory); await f.write('reports/holes.json', browser);
  assert.equal((await f.external()).accepted, true);
  delete browser.checks.freshOfflineReopen.projectSha256; await f.write('reports/holes.json', browser);
  assert.equal((await f.external()).accepted, false);
  browser.checks.freshOfflineReopen.projectSha256 = sha('downloaded project'); browser.checks.freshOfflineReopen.sourceChangeAfterReopen = false;
  await f.write('reports/holes.json', browser); assert.equal((await f.external()).accepted, false);
  browser.checks.freshOfflineReopen.sourceChangeAfterReopen = true; await f.write('reports/holes.json', browser);
  await f.write('tests/fixtures/external-hole-project.mjs', 'changed fixture'); assert.equal((await f.external()).accepted, false);
});

test('drawing T12 requires both scale states, four tolerance cases and all five paper sizes', async t => {
  const f = await fixture(t);
  await f.write('scripts/formcad-drawing-t12.mjs', 'fixture T12 verifier');
  const dependencies = ['scripts/formcad-inspect-print.py', 'scripts/formcad-inspect-drawing-svg.py',
    'scripts/formcad-inspect-drawing-dxf.py', 'tests/fixtures/drawing-t12.mjs', 'tests/fixtures/drawing-svg.mjs', 'tests/cad-corpus/fillet-shell.partmode.json'];
  for (const file of dependencies) {
    await mkdir(path.dirname(path.join(f.root, file)), { recursive: true });
    await f.write(file, 'fixture dependency ' + file);
  }
  for (const [stem, pdf] of [['initial-100', 'PDF 50'], ['changed-150', 'PDF 75'], ['hollow-section', 'hollow PDF']]) {
    await f.write('reports/' + stem + '.pdf', pdf);
    await f.write('reports/' + stem + '.dxf', 'DXF ' + pdf);
  }
  const drawingPair = length => ({ sha256: sha('PDF ' + length), svg: { matchingVectorLengthsMm: [length], pdfComparison: { sha256: sha('PDF ' + length) } },
    dxf: { sha256: sha('DXF PDF ' + length), matchingVectorLengthsMm: [length], pdfComparison: { pdfSha256: sha('PDF ' + length) }, audit: { errors: [], fixes: [] } } });
  const report = { ...f.browser, schema: 'formcad.offline-drawing-t12/v1',
    verifier: { sha256: sha('fixture T12 verifier'), dependencies: dependencies.map(file => ({ path: file, sha256: sha('fixture dependency ' + file) })) },
    checks: { initial: { modelMm: 100, paperMm: 50, ...drawingPair(50) }, edit: { modelMm: 150, paperMm: 75, ...drawingPair(75) },
      tolerances: { cases: [{}, {}, {}, {}] }, isoPaperSizes: { cases: ['a0', 'a1', 'a2', 'a3', 'a4'].map(size => ({ size })) },
      manufacturingSymbols: {}, activeSvgSheet: {}, freshReopen: {}, staleReference: { rejected: true, dxfMessage: 'Persistent topology is stale', downloads: [] }, repairedReference: {},
      activeDxfSheet: {}, outputControls: {}, hollowSection: { sha256: sha('hollow PDF'), dxf: { sha256: sha('DXF hollow PDF'), sectionContourCounts: [2], pdfComparison: { pdfSha256: sha('hollow PDF') }, audit: { errors: [], fixes: [] } } },
      sectionSvgClipping: { sha256: sha('PDF section'), svg: { clipCount: 3, browserRaster: { sha256: sha('browser PNG') }, pdfComparison: { sha256: sha('PDF section') } } } } };
  f.matrix.externalGates = [{ id: 'windows-chrome-offline-drawing-t12' }];
  f.inventory.reports = { 'windows-chrome-offline-drawing-t12': { path: 'reports/t12.json' } };
  await f.write('reports/evidence.json', f.inventory); await f.write('reports/t12.json', report);
  assert.equal((await f.external()).accepted, true);
  const comparison = report.checks.initial.dxf.pdfComparison;
  report.checks.initial.dxf.pdfComparison = { sha256: report.checks.initial.sha256 };
  await f.write('reports/t12.json', report);
  assert.match((await f.external()).results[0].reasons.join(), /DXF scale/);
  report.checks.initial.dxf.pdfComparison = comparison;
  await f.write('reports/t12.json', report);
  for (const [file, original] of [['changed-150.pdf', 'PDF 75'], ['hollow-section.dxf', 'DXF hollow PDF']]) {
    await f.write('reports/' + file, 'replaced');
    assert.equal((await f.external()).accepted, false);
    await f.write('reports/' + file, original);
  }
  assert.equal((await f.external()).accepted, true);
  const removed = report.checks.isoPaperSizes.cases.pop(); await f.write('reports/t12.json', report);
  assert.equal((await f.external()).accepted, false);
  report.checks.isoPaperSizes.cases.push(removed);
  report.checks.hollowSection.dxf.sectionContourCounts = [1];
  await f.write('reports/t12.json', report);
  assert.match((await f.external()).results[0].reasons.join(), /inner boundaries/);
  report.checks.hollowSection.dxf.sectionContourCounts = [2];
  report.checks.edit.dxf.audit.fixes.push('reader repaired entity');
  await f.write('reports/t12.json', report);
  assert.match((await f.external()).results[0].reasons.join(), /DXF scale/);
  report.checks.edit.dxf.audit.fixes = [];
  report.checks.sectionSvgClipping.svg.browserRaster.sha256 = '';
  await f.write('reports/t12.json', report);
  assert.match((await f.external()).results[0].reasons.join(), /clipping evidence/);
  report.checks.sectionSvgClipping.svg.browserRaster.sha256 = sha('browser PNG');
  await f.write('reports/t12.json', report);
  await f.write('scripts/formcad-inspect-drawing-svg.py', 'changed verifier implementation');
  assert.match((await f.external()).results[0].reasons.join(), /verifier dependency/);
});

test('XCAF native readback binds metadata oracles, actual browser exports and unchanged shared resources', async t => {
  const f = await fixture(t);
  const ids = ['ap214-mm', 'ap242-mm', 'ap214-inch'];
  const dir = 'tests/fixtures/step-xcaf/';
  await mkdir(path.join(f.root, dir), { recursive: true });
  await f.write('scripts/offline-step-xcaf-smoke.mjs', 'fixture XCAF browser verifier');
  await f.write('scripts/formcad-step-xcaf-native.py', '# fixture XCAF native verifier');
  for (const id of ids) await f.write(dir + id + '.step', id + ' source');
  const fixtures = { cases: ids.map(id => ({ id, source: { sha256: sha(id + ' source') }, sourceUnits: id.endsWith('inch') ? 'in' : 'mm' })) };
  await f.write(dir + 'fixtures.json', fixtures);
  const dependencies = await Promise.all(['fixtures.json', ...ids.map(id => id + '.step')].map(async file => ({ path: dir + file, sha256: sha(await readFile(path.join(f.root, dir, file))) })));
  const browser = { schema: 'datumleaf.offline-step-xcaf/v1', ok: true, htmlSha256: f.browser.html.sha256,
    environment: f.browser.environment, verifier: { sha256: sha('fixture XCAF browser verifier'), dependencies },
    checks: Object.fromEntries(fixtures.cases.map(fixture => [fixture.id, { source: fixture.source, sourceUnits: fixture.sourceUnits,
      saved: { sha256: sha(fixture.id + ' saved') }, parts: 3, assemblies: 2, sharedResources: 3, exactResourcesUnchanged: true,
      importedBodies: Array(6).fill({}), reopenedBodies: Array(6).fill({}) }])),
    exports: ids.map(id => ({ id, file: { sha256: sha(id + ' export') } })), errors: [], networkRequests: [] };
  browser.checks.rejectMalformedPreservesProject = { currentDocumentUnchanged: true };
  await f.write('reports/xcaf-browser.json', browser);
  const native = { schema: 'datumleaf.step-xcaf-native/v1', stage: 'readback', ok: true,
    verifier: { sha256: sha('# fixture XCAF native verifier') }, fixtures: { sha256: dependencies[0].sha256 },
    environment: { cadquery: 'fixture', nativeOCP: 'fixture' }, htmlSha256: browser.htmlSha256,
    browserReport: { sha256: sha(await readFile(path.join(f.root, 'reports/xcaf-browser.json'))) },
    checks: Object.fromEntries(browser.exports.map(item => [item.id, { source: item.file, graph: { definitions: Array(5).fill({}), leaves: Array(6).fill({}) } }])) };
  f.matrix.externalGates.push({ id: 'independent-step-xcaf-cad' });
  f.inventory.reports['independent-step-xcaf-cad'] = { path: 'reports/xcaf-native.json', sourceReport: 'reports/xcaf-browser.json' };
  await f.write('reports/evidence.json', f.inventory); await f.write('reports/xcaf-native.json', native);
  assert.equal((await f.external()).accepted, true);
  native.checks['ap214-inch'].source = { sha256: sha('substituted export') };
  await f.write('reports/xcaf-native.json', native); assert.equal((await f.external()).accepted, false);
  native.checks['ap214-inch'].source = browser.exports[2].file;
  browser.checks['ap214-inch'].exactResourcesUnchanged = false;
  await f.write('reports/xcaf-browser.json', browser);
  native.browserReport.sha256 = sha(await readFile(path.join(f.root, 'reports/xcaf-browser.json')));
  await f.write('reports/xcaf-native.json', native); assert.equal((await f.external()).accepted, false);
  browser.checks['ap214-inch'].exactResourcesUnchanged = true;
  await f.write('reports/xcaf-browser.json', browser);
  native.browserReport.sha256 = sha(await readFile(path.join(f.root, 'reports/xcaf-browser.json')));
  native.fixtures.sha256 = sha('different native oracles');
  await f.write('reports/xcaf-native.json', native); assert.equal((await f.external()).accepted, false);
});

test('cross-machine transfer binds distinct Windows hardware identities and unchanged source artifacts', async t => {
  const f = await fixture(t);
  await f.write('scripts/offline-transfer-smoke.mjs', 'fixture transfer verifier');
  f.browser.environment.hostId = sha('a1b2c3d4-5678-9abc-def0-123456789abc');
  f.browser.environment.hostIdMethod = 'sha256-smbios-uuid-v1';
  f.browser.environment.hostname = 'reused-runner-name';
  f.browser.environment.githubRunId = 'same-workflow-run';
  f.browser.checks.portableProject = { projectSha256: sha('actual saved project'), documentSha256: sha('canonical project') };
  await f.write('reports/browser.json', f.browser);
  const report = { schema: 'datumleaf.offline-transfer/v1', ok: true, html: f.browser.html,
    verifier: { sha256: sha('fixture transfer verifier'), dependencies: structuredClone(f.browser.verifier.dependencies) },
    sourceReport: { sha256: sha(await readFile(path.join(f.root, 'reports/browser.json'))) },
    transferredProject: { sha256: f.browser.checks.portableProject.projectSha256 },
    sourceEnvironment: structuredClone(f.browser.environment),
    environment: { ...f.browser.environment, hostId: sha('b1b2c3d4-5678-9abc-def0-123456789abc') },
    checks: { freshOfflineStartup: {}, transferredExactGeometry: {
      documentSha256: f.browser.checks.portableProject.documentSha256, exactResourcesUnchanged: true, embeddedResourceCount: 1,
      geometry: { valid: true, brepValid: true, solidCount: 1, volume: 150 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8 } },
      targetSave: { documentUnchanged: true, sha256: sha('target saved file') } }, errors: [], networkRequests: [] };
  f.matrix.externalGates.push({ id: 'windows-cross-machine-portability' });
  f.inventory.reports['windows-cross-machine-portability'] = { path: 'reports/transfer.json', sourceReport: 'reports/browser.json' };
  await f.write('reports/evidence.json', f.inventory); await f.write('reports/transfer.json', report);
  assert.equal((await f.external()).accepted, true);
  const cases = [
    ['the same hardware after hostname/job changes', (candidate, source) => {
      candidate.environment.hostId = source.environment.hostId;
      candidate.environment.hostname = 'renamed-machine'; candidate.environment.githubRunId = 'another-job';
    }, /SMBIOS hardware identities/],
    ['legacy hostname hashes even when both differ', (candidate, source) => {
      source.environment.hostIdMethod = candidate.environment.hostIdMethod = candidate.sourceEnvironment.hostIdMethod = 'sha256-hostname-v1';
    }, /SMBIOS hardware identities/],
    ['a missing target hardware identity', candidate => { delete candidate.environment.hostId; }, /SMBIOS hardware identities/],
    ['a mismatched echoed source identity method', candidate => { candidate.sourceEnvironment.hostIdMethod = 'sha256-hostname-v1'; }, /SMBIOS hardware identities/],
    ['a mismatched echoed source host', candidate => { candidate.sourceEnvironment.hostId = sha('substituted host'); }, /SMBIOS hardware identities/],
    ['a non-Windows source', (candidate, source) => { source.environment.platform = 'linux'; candidate.sourceEnvironment.platform = 'linux'; }, /Wrong operating system/],
    ['a non-Windows target', candidate => { candidate.environment.platform = 'linux'; }, /Wrong operating system/],
    ['a missing target identity-helper hash', candidate => { candidate.verifier.dependencies = []; }, /verifier dependency/],
    ['a stale target identity-helper hash', candidate => { candidate.verifier.dependencies[0].sha256 = sha('old helper'); }, /verifier dependency/],
    ['a duplicate target identity-helper hash', candidate => { candidate.verifier.dependencies.push(candidate.verifier.dependencies[0]); }, /verifier dependency/],
    ['a missing source identity-helper hash', (candidate, source) => { source.verifier.dependencies = []; }, /verifier dependency/],
    ['a stale source identity-helper hash', (candidate, source) => { source.verifier.dependencies[0].sha256 = sha('old helper'); }, /verifier dependency/],
    ['a substituted project', candidate => { candidate.transferredProject.sha256 = sha('different project'); }, /actual project saved/],
    ['changed exact geometry', candidate => { candidate.checks.transferredExactGeometry.geometry.volume += 1; }, /Cross-machine exact geometry/],
  ];
  for (const [name, change, expectedReason] of cases) {
    await t.test('rejects ' + name, async () => {
      const candidate = structuredClone(report), source = structuredClone(f.browser);
      change(candidate, source);
      await f.write('reports/browser.json', source);
      candidate.sourceReport.sha256 = sha(await readFile(path.join(f.root, 'reports/browser.json')));
      await f.write('reports/transfer.json', candidate);
      const result = await f.external();
      assert.equal(result.accepted, false);
      const crossMachine = result.results.find(entry => entry.gateId === 'windows-cross-machine-portability');
      assert.match(crossMachine.reasons.join('\n'), expectedReason);
    });
  }
});

test('representative-scale acceptance cannot be approved with a status or unrelated report', async t => {
  const f = await fixture(t);
  f.matrix.externalGates.push({ id: 'windows-representative-scale', status: 'verified' });
  f.inventory.reports['windows-representative-scale'] = { path: 'reports/browser.json' };
  await f.write('reports/evidence.json', f.inventory);
  const result = await f.external();
  assert.equal(result.accepted, false);
  assert.match(result.results[1].reasons.join(), /Unexpected representative scale report schema/);
});

test('release validation requires current complete regression and external evidence', async t => {
  const f = await fixture(t);
  assert.equal((await f.release()).ok, true);
  const missing = await checkRelease(f.root, [], undefined);
  assert.equal(missing.ok, false);
  assert(missing.reasons.some(reason => reason.includes('Current regression reports')));
  f.matrix.deliveryStatus = 'partial';
  await f.refresh();
  assert.equal((await f.release()).ok, false);
});

test('a passing regression for another artifact is rejected', async t => {
  const f = await fixture(t);
  const report = JSON.parse(await readFile(path.join(f.root, 'reports/regression.json')));
  report.artifactAtEnd.sha256 = '0'.repeat(64);
  await f.write('reports/regression.json', report);
  const result = await f.release();
  assert.equal(result.ok, false);
  assert(result.reasons.some(reason => reason.includes('current HTML artifact')));
});

test('CI can prove its inputs and regression set without granting a complete release', async t => {
  const f = await fixture(t);
  f.matrix.deliveryStatus = 'partial';
  await f.refresh();
  const result = await f.release();
  assert.equal(result.buildAndRegressionsPassed, true);
  assert.equal(result.ok, false);
  assert.equal((await checkRelease(f.root, [], 'reports/evidence.json')).buildAndRegressionsPassed, false);
  await f.write('dist/Datumleaf.html', 'replaced candidate');
  assert.equal((await f.release()).buildAndRegressionsPassed, false);
});

test('fingerprints include template, CSS, icon, WASM, builder, license and lockfile with normalized paths', async t => {
  const f = await fixture(t);
  const original = await fingerprintInputs(f.root, true);
  for (const file of ['src/page.html', 'src/static/style.css', 'src/static/icon.svg', 'src/static/kernel.wasm',
    'scripts/build-offline.mjs', 'LICENSE', 'package-lock.json']) {
    assert(original.files.some(entry => entry.path === file));
  }
  assert(original.files.every(entry => !entry.path.includes('\\')));
  await f.write('src/static/style.css', 'body { color: white }');
  const changed = await fingerprintInputs(f.root);
  assert.notEqual(changed.digest, original.digest);
  const result = await f.release();
  assert.equal(result.ok, false);
  assert(result.reasons.some(reason => reason.includes('Build inputs changed')));
  assert(result.reasons.some(reason => reason.includes('source fingerprint is stale')));
});

test('drawing release evidence must contain completed native print previews', async t => {
  const f = await fixture(t);
  await f.write('scripts/formcad-offline-output.mjs', 'fixture print verifier');
  await f.write('scripts/formcad-inspect-print.py', 'fixture print inspector');
  f.matrix.externalGates = [{ id: 'chrome-offline-drawing-output', status: 'verified' }];
  const report = structuredClone(f.browser);
  report.schema = 'formcad.offline-output/v1';
  report.verifier.sha256 = sha('fixture print verifier');
  report.verifier.dependencies = [{ path: 'scripts/formcad-inspect-print.py', sha256: sha('fixture print inspector') }];
  report.environment.headless = false;
  const checks = ['plate100', 'plate150', 'plateSvg', 'assemblySvgBom', 'assemblyPdfSheetsAndBom', 'print',
    'chromiumPrintPdf', 'printVectorReadback', 'unicodeDirectPdf', 'unicodePrintFrame', 'unicodePrintReadback',
    'nativePrintPreview', 'unicodeNativePrintPreview'];
  report.checks = Object.fromEntries(checks.map(key => [key, {}]));
  report.checks.nativePrintPreview.cancelled = true;
  report.checks.unicodeNativePrintPreview.cancelled = true;
  await f.write('reports/print.json', report);
  await f.write('reports/evidence.json', { schema: 'formcad.external-evidence/v1',
    reports: { 'chrome-offline-drawing-output': { path: 'reports/print.json' } } });
  assert.equal((await f.external()).accepted, true);
  report.checks.nativePrintPreview.cancelled = false;
  await f.write('reports/print.json', report);
  const result = await f.external();
  assert.equal(result.accepted, false);
  assert.match(result.results[0].reasons.join(), /Native print preview/);
});

test('sheet metal requires the downloaded DXF, correct bend position and actual project', async t => {
  const f = await fixture(t), id = 'windows-chrome-offline-sheetmetal-ui';
  const verifier = 'Synthetic sheet metal contract';
  await f.write('scripts/offline-sheetmetal-ui-smoke.mjs', verifier);
  const allowance = 2.4 * 2 * Math.PI / 3;
  const report = { schema: 'formcad.offline-sheetmetal-ui/v1', ok: true, verifier: { sha256: sha(verifier) },
    htmlSha256: f.browser.html.sha256, environment: f.browser.environment, errors: [], networkRequests: [],
    checks: { noBase: { refused: true, documentPreserved: true }, baseFlange: { volumeMm3: 6000 },
      angle45: { exactVolumeMm3: 8196.34954084936 }, editAngle: { volumeMm3: 8523.5987755983 },
      undoRedo: { restored45: true, restored120: true }, invalidAngle: { rejected: 180, documentPreserved: true },
      flatPattern: { volumeMm3: 8502.654824574369, neutralAllowanceMm: allowance },
      dxfBendLines: { count: 1, centerYMm: -allowance / 2, sha256: sha('dxf') },
      projectRoundTrip: { canonicalDocumentEqual: true, degrees: 120, sha256: sha('mcad') } } };
  f.matrix.externalGates.push({ id });
  f.inventory.reports[id] = { path: 'reports/sheet.json' };
  await f.write('reports/evidence.json', f.inventory);
  await f.write('reports/sheet.json', report);
  await f.write('reports/angle120-flat.dxf', 'dxf');
  await f.write('reports/angle120.mcad', 'mcad');
  assert.equal((await f.external()).accepted, true);
  for (const [file, original] of [['angle120-flat.dxf', 'dxf'], ['angle120.mcad', 'mcad']]) {
    await f.write('reports/' + file, 'replaced');
    assert.equal((await f.external()).accepted, false);
    await f.write('reports/' + file, original);
  }
  report.checks.dxfBendLines.centerYMm = 0;
  await f.write('reports/sheet.json', report);
  assert.equal((await f.external()).accepted, false);
});

test('slider evidence rejects endpoint-only travel, missed contact, missed overlap and a substituted project', async t => {
  const f = await fixture(t), id = 'windows-chrome-offline-mechanical';
  const verifier = 'Synthetic slider report contract';
  await f.write('scripts/offline-mechanical-smoke.mjs', verifier);
  const samples = [0, 35, 36, 37, 50, 57, 58, 59, 100, 50].map(station => ({
    station, gapMm: Math.max(0, 36 - station, station - 58),
    overlapMm3: 96 * Math.max(0, Math.min(station + 14, 58) - Math.max(station, 50)),
  }));
  const report = { schema: 'datumleaf.offline-mechanical/v1', ok: true, verifier: { sha256: sha(verifier) },
    htmlSha256: f.browser.html.sha256, environment: f.browser.environment, errors: [], networkRequests: [],
    checks: { sharedEdit: {}, independentEdit: {}, independentReopen: {}, replacement: {}, pointerInwardFromStop: {},
      limitedStationControls: { remainingDof: 1 }, sliderReopen: { remainingDof: 1 },
      midstroke: { samples, savedSha256: sha('travel'), reopenedAndReturned: true } } };
  f.matrix.externalGates.push({ id });
  f.inventory.reports[id] = { path: 'reports/slider.json' };
  await f.write('reports/evidence.json', f.inventory);
  await f.write('reports/Travel-50mm.mcad', 'travel');
  await f.write('reports/slider.json', report);
  const result = await f.external();
  assert.equal(result.accepted, true, JSON.stringify(result.results));
  for (const mutation of [rows => rows.splice(1, 7), rows => { rows[2].gapMm = 1; }, rows => { rows[4].overlapMm3 = 0; }]) {
    const changed = structuredClone(report);
    mutation(changed.checks.midstroke.samples);
    await f.write('reports/slider.json', changed);
    assert.equal((await f.external()).accepted, false);
  }
  await f.write('reports/slider.json', report);
  await f.write('reports/Travel-50mm.mcad', 'another project');
  assert.equal((await f.external()).accepted, false);
});
