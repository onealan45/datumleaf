import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const out = resolve(process.argv[2] || resolve(root, 'reports/occt-candidate'));
await mkdir(out, { recursive: true });
const digest = async name => {
  const bytes = await readFile(resolve(out, name));
  return { name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
};
const near = (actual, expected, label, tolerance = 1e-4) => assert(Number.isFinite(actual)
  && Math.abs(actual - expected) <= tolerance, `${label}: ${actual} differs from analytic ${expected}`);
const report = { schema: 'datumleaf.occt-candidate-wasm/v1', ok: false, startedAt: new Date().toISOString(),
  environment: { node: process.version, platform: process.platform, arch: process.arch },
  applicationIntegrated: false, vendorReplaced: false, checks: {}, exports: [] };
let oc;

function children(shape, kind) {
  const iterator = new oc.TopExp_Explorer_2(shape, oc.TopAbs_ShapeEnum[kind], oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  const values = [];
  try {
    for (; iterator.More(); iterator.Next()) values.push(iterator.Current());
    return values;
  } finally { iterator.delete(); }
}

function inspect(shape) {
  const check = new oc.BRepCheck_Analyzer(shape, true, false);
  const box = new oc.Bnd_Box_1(), volume = new oc.GProp_GProps_1(), area = new oc.GProp_GProps_1();
  const solids = children(shape, 'TopAbs_SOLID'), faces = children(shape, 'TopAbs_FACE');
  const cylinders = [];
  let low, high;
  try {
    oc.BRepBndLib.AddOptimal(shape, box, false, false);
    low = box.CornerMin(); high = box.CornerMax();
    oc.BRepGProp.VolumeProperties_1(shape, volume, true, false, false);
    oc.BRepGProp.SurfaceProperties_1(shape, area, false, false);
    for (const item of faces) {
      const face = oc.TopoDS.Face_1(item), adaptor = new oc.BRepAdaptor_Surface_2(face, true);
      try {
        if (adaptor.GetType().value !== oc.GeomAbs_SurfaceType.GeomAbs_Cylinder.value) continue;
        const cylinder = adaptor.Cylinder(), point = cylinder.Location();
        try { cylinders.push({ radius: cylinder.Radius(), xy: [point.X(), point.Y()] }); }
        finally { point.delete(); cylinder.delete(); }
      } finally { adaptor.delete(); face.delete(); }
    }
    return { valid: check.IsValid_2(), solidCount: solids.length, faceCount: faces.length,
      volumeMm3: solids.length ? volume.Mass() : null, areaMm2: area.Mass(),
      boundsMm: [[low.X(), low.Y(), low.Z()], [high.X(), high.Y(), high.Z()]], cylinders };
  } finally {
    for (const item of [...solids, ...faces, low, high, check, box, volume, area]) item?.delete();
  }
}

function assertGeometry(actual, expected, label) {
  assert.equal(actual.valid, true, `${label}: valid exact B-rep`);
  assert.equal(actual.solidCount, expected.solidCount, `${label}: solid count`);
  if (expected.solidCount) near(actual.volumeMm3, expected.volumeMm3, `${label}: volume`);
  else { assert.equal(actual.faceCount, 1); near(actual.areaMm2, expected.areaMm2, `${label}: area`); }
  actual.boundsMm.flat().forEach((value, index) => near(value, expected.boundsMm.flat()[index], `${label}: bounds`, 1e-5));
  assert.equal(actual.cylinders.length, expected.cylinders.length);
  for (const expectedCylinder of expected.cylinders) {
    const matches = actual.cylinders.filter(c => c.xy.every((value, index) => Math.abs(value - expectedCylinder.xy[index]) < 1e-5));
    assert.equal(matches.length, 1, `${label}: uniquely located analytic cylinder`);
    near(matches[0].radius, expectedCylinder.radius, `${label}: radius`, 1e-6);
  }
}

async function readIges(name, { invalid = false } = {}) {
  const path = `/${name}`, reader = new oc.IGESControl_Reader_1(), progress = new oc.Message_ProgressRange_1();
  const keys = ['xstep.cascade.unit', 'read.stdsameparameter.mode', 'read.iges.onlyvisible'];
  for (const key of keys) assert(oc.Interface_Static.IsPresent(key), `IGES policy ${key} exists`);
  const previous = [oc.Interface_Static.CVal(keys[0]), oc.Interface_Static.IVal(keys[1]), oc.Interface_Static.IVal(keys[2])];
  let shape;
  try {
    assert(oc.Interface_Static.SetCVal(keys[0], 'MM'));
    assert(oc.Interface_Static.SetIVal(keys[1], 1));
    reader.SetReadVisible(false);
    oc.FS.writeFile(path, await readFile(resolve(out, name)));
    const status = reader.ReadFile(path);
    if (invalid) {
      const transferredRoots = status.value === oc.IFSelect_ReturnStatus.IFSelect_RetDone.value ? reader.TransferRoots(progress) : 0;
      assert.equal(transferredRoots, 0, 'Malformed IGES must not produce accepted geometry');
      assert.equal(reader.NbShapes(), 0);
      const empty = reader.OneShape();
      try { assert.equal(empty.IsNull(), true); } finally { empty.delete(); }
      return { acceptedGeometry: false, status: status.value, transferredRoots, shapeIsNull: true };
    }
    assert.equal(status.value, oc.IFSelect_ReturnStatus.IFSelect_RetDone.value, `${name}: IGES read status`);
    assert(reader.TransferRoots(progress) > 0, `${name}: roots transferred`);
    shape = reader.OneShape();
    assert.equal(shape.IsNull(), false);
    return shape;
  } finally {
    oc.FS.analyzePath(path).exists && oc.FS.unlink(path);
    reader.delete(); progress.delete();
    const restored = [oc.Interface_Static.SetCVal(keys[0], previous[0]), oc.Interface_Static.SetIVal(keys[1], previous[1]), oc.Interface_Static.SetIVal(keys[2], previous[2])];
    if (!restored.every(Boolean)) { shape?.delete(); assert.fail('IGES reader policy restoration failed'); }
    assert.deepEqual([oc.Interface_Static.CVal(keys[0]), oc.Interface_Static.IVal(keys[1]), oc.Interface_Static.IVal(keys[2])], previous);
    assert.equal(oc.FS.analyzePath(path).exists, false);
  }
}

async function writeIges(shape, id, expected) {
  const name = `${id}-candidate.igs`, path = `/${name}`;
  const writer = new oc.IGESControl_Writer_2('MM', 1), progress = new oc.Message_ProgressRange_1();
  try {
    assert.equal(writer.AddShape(shape, progress), true);
    writer.ComputeModel();
    assert.equal(writer.Write_2(path, false), true);
    const bytes = oc.FS.readFile(path);
    assert(bytes.length > 100, 'Writer produced an actual IGES file');
    await writeFile(resolve(out, name), bytes);
    report.exports.push({ id, file: await digest(name), expected });
  } finally {
    oc.FS.analyzePath(path).exists && oc.FS.unlink(path);
    writer.delete(); progress.delete();
  }
}

async function directRadius(shape, expected) {
  const solids = children(shape, 'TopAbs_SOLID');
  assert.equal(solids.length, 1, 'Local face offset requires one actual solid root');
  const faces = children(solids[0], 'TopAbs_FACE'), candidates = [];
  for (const item of faces) {
    const face = oc.TopoDS.Face_1(item), surface = new oc.BRepAdaptor_Surface_2(face, true);
    try {
      if (surface.GetType().value !== oc.GeomAbs_SurfaceType.GeomAbs_Cylinder.value) continue;
      const cylinder = surface.Cylinder(), point = cylinder.Location();
      try { if (Math.abs(point.X()-40) < 1e-5 && Math.abs(point.Y()-20) < 1e-5) candidates.push(face.clone()); }
      finally { point.delete(); cylinder.delete(); }
    } finally { surface.delete(); face.delete(); }
  }
  const maker = new oc.BRepOffset_MakeOffset(), progress = new oc.Message_ProgressRange_1();
  let result, generated, modified;
  try {
    assert.equal(candidates.length, 1);
    maker.Initialize(solids[0], 0, 1e-6, oc.BRepOffset_Mode.BRepOffset_Skin, false, false,
      oc.GeomAbs_JoinType.GeomAbs_Intersection, false, true);
    maker.SetOffsetOnFace(candidates[0], -1);
    maker.MakeOffsetShape(progress);
    assert.equal(maker.IsDone(), true);
    assert.equal(maker.Error().value, oc.BRepOffset_Error.BRepOffset_NoError.value);
    result = maker.Shape();
    const changed = structuredClone(expected);
    changed.volumeMm3 -= Math.PI * (4 ** 2 - 3 ** 2) * 8;
    changed.cylinders.find(c => c.xy[0] === 40 && c.xy[1] === 20).radius = 4;
    const geometry = inspect(result);
    assertGeometry(geometry, changed, 'true cylindrical face offset');
    generated = maker.Generated(candidates[0]); modified = maker.Modified(candidates[0]);
    assert.equal(generated.Size(), 1);
    assert.equal(modified.Size(), 0);
    assert.equal(maker.IsDeleted(candidates[0]), false);
    report.checks.directFaceOffset = { geometry, generated: generated.Size(), modified: modified.Size(), isDeleted: false };
    await writeIges(result, 'direct-radius', changed);
  } finally {
    for (const item of [generated, modified, result, ...candidates, ...faces, ...solids, progress, maker]) item?.delete();
  }
}

async function nativeStep(item) {
  assert.deepEqual(await digest(item.source.name), item.source);
  const path = '/' + item.source.name;
  const format = new oc.TCollection_ExtendedString_2('XmlOcaf', true);
  const document = new oc.TDocStd_Document(format);
  const documentHandle = new oc.Handle_TDocStd_Document_2(document);
  const reader = new oc.STEPCAFControl_Reader();
  const progress = new oc.Message_ProgressRange_1(), roots = new oc.TDF_LabelSequence();
  let main, shapeToolHandle, colorToolHandle, label, shape, color;
  try {
    oc.FS.writeFile(path, await readFile(resolve(out, item.source.name)));
    reader.SetNameMode(true); reader.SetColorMode(true); reader.SetLayerMode(true);
    assert.equal(reader.ReadFile(path).value, oc.IFSelect_ReturnStatus.IFSelect_RetDone.value);
    assert.equal(reader.NbRootsForTransfer(), 1);
    const sourceLengthUnits = reader.SourceLengthUnits().split('\n').filter(Boolean);
    assert.deepEqual(sourceLengthUnits, item.sourceLengthUnits);
    reader.SetSystemLengthUnit(1);
    assert.equal(reader.SystemLengthUnit(), 1);
    assert.equal(reader.Transfer(documentHandle, progress), true);
    main = document.Main();
    shapeToolHandle = oc.XCAFDoc_DocumentTool.ShapeTool(main);
    colorToolHandle = oc.XCAFDoc_DocumentTool.ColorTool(main);
    shapeToolHandle.get().GetFreeShapes(roots);
    assert.equal(roots.Length(), 1);
    label = roots.Value(1);
    const name = oc.datumleafLabelName(label);
    assert.equal(name, item.name, 'XCAF names must survive UTF-8 without replacement characters');
    shape = oc.XCAFDoc_ShapeTool.GetShape_2(label);
    const geometry = inspect(shape);
    assertGeometry(geometry, item.expected, 'native named STEP import');
    color = new oc.Quantity_Color_1();
    assert.equal(colorToolHandle.get().GetColor_4(label, oc.XCAFDoc_ColorType.XCAFDoc_ColorSurf, color), true);
    const rgbLinear = [color.Red(), color.Green(), color.Blue()];
    rgbLinear.forEach((value, index) => near(value, item.rgbLinear[index], 'native STEP colour', 1e-7));
    return { source: item.source, name, rgbLinear, geometry, sourceLengthUnits, targetUnitMm: 1 };
  } finally {
    try { oc.FS.unlink(path); } catch {}
    // documentHandle owns the intrusive reference. Do not delete the raw
    // document again after releasing that handle.
    for (const value of [color, shape, label, roots, colorToolHandle, shapeToolHandle, main, reader, progress, documentHandle, format]) value?.delete();
  }
}

try {
  const inputs = JSON.parse(await readFile(resolve(out, 'candidate-inputs.json'), 'utf8'));
  report.config = await digest('custom_build_iges.yml');
  assert.deepEqual(report.config, inputs.config);
  report.glue = await digest('replicad_iges_candidate.js');
  report.wasm = await digest('replicad_iges_candidate.wasm');
  const verifier = await readFile(fileURLToPath(import.meta.url));
  report.verifier = { name: 'verify-wasm.mjs', sha256: createHash('sha256').update(verifier).digest('hex') };
  globalThis.require = createRequire(import.meta.url); globalThis.__dirname = out;
  await writeFile(resolve(out, 'candidate-loader.mjs'), await readFile(resolve(out, report.glue.name)));
  const { default: initialize } = await import(pathToFileURL(resolve(out, 'candidate-loader.mjs')));
  const wasm = await WebAssembly.compile(await readFile(resolve(out, report.wasm.name)));
  oc = await initialize({ instantiateWasm(imports, receive) {
    const instance = new WebAssembly.Instance(wasm, imports); receive(instance, wasm); return instance.exports;
  } });
  for (const symbol of ['IGESControl_Reader_1', 'IGESControl_Writer_2', 'BRepOffset_MakeOffset', 'BRepOffset_Error',
    'STEPCAFControl_Reader', 'TDF_LabelSequence', 'datumleafLabelName']) {
    assert(oc[symbol], `Required candidate binding ${symbol}`);
  }
  for (const item of inputs.cases) {
    assert.deepEqual(await digest(item.source.name), item.source);
    const shape = await readIges(item.source.name);
    try {
      const geometry = inspect(shape);
      assertGeometry(geometry, item.expected, item.id);
      report.checks[item.id] = { source: item.source, geometry, globalReaderPolicyRestored: true };
      await writeIges(shape, item.id, item.expected);
      if (item.id === 'solid-mm') await directRadius(shape, item.expected);
    } finally { shape.delete(); }
  }
  assert.deepEqual(await digest(inputs.invalid.name), inputs.invalid);
  report.checks.invalidRejected = await readIges(inputs.invalid.name, { invalid: true });
  report.checks.nativeNamedStep = await nativeStep(inputs.nativeStep);
  report.ok = true;
} catch (error) {
  report.error = error?.stack || String(error);
} finally {
  await writeFile(resolve(out, 'wasm-report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), exports: report.exports.length, error: report.error }));
}
if (!report.ok) process.exitCode = 1;
