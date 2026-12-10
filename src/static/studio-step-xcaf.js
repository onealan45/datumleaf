const identity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const dispose = (value) => { try { value?.delete?.(); } catch {} };

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function labelEntry(label) {
  const tags = [];
  let current = label;
  try {
    while (!current.IsNull()) {
      if (tags.length > 64) fail('STEP_LABEL_DEPTH_LIMIT', 'STEP label nesting exceeds the supported limit.');
      tags.push(current.Tag());
      const parent = current.Father();
      if (current !== label) dispose(current);
      current = parent;
    }
    return tags.reverse().join(':');
  } finally {
    if (current !== label) dispose(current);
  }
}

function locationMatrix(location) {
  const transform = location.Transformation();
  try {
    const matrix = identity();
    for (let column = 0; column < 4; column++) for (let row = 0; row < 3; row++) {
      matrix[column * 4 + row] = transform.Value(row + 1, column + 1);
    }
    if (matrix.some(value => !Number.isFinite(value)) || Math.abs(transform.ScaleFactor() - 1) > 1e-10 || transform.IsNegative()) {
      fail('STEP_NONRIGID_OCCURRENCE', 'STEP occurrence placement must be a finite rigid transform.');
    }
    return matrix;
  } finally {
    dispose(transform);
    dispose(location);
  }
}

export function studioStepSourceUnits(names) {
  const units = [...new Set(names.map(value => String(value).trim()).filter(Boolean))];
  const common = {
    millimetre: ['mm', 1], millimeter: ['mm', 1], mm: ['mm', 1],
    centimetre: ['cm', 10], centimeter: ['cm', 10], cm: ['cm', 10],
    metre: ['m', 1000], meter: ['m', 1000], m: ['m', 1000],
    inch: ['in', 25.4], in: ['in', 25.4], foot: ['ft', 304.8], feet: ['ft', 304.8],
  };
  const recognized = units.map(value => common[value.toLowerCase()] || null);
  const single = recognized[0] && recognized.every(value => value?.[0] === recognized[0][0]) ? recognized[0] : null;
  return { sourceLengthUnits: units, sourceUnits: single?.[0] || (units.length > 1 ? 'mixed' : 'unknown'), sourceUnitScaleToMm: single?.[1] ?? null };
}

export function readStudioStepXcaf(rc, bytes, limits) {
  const oc = rc.getOC();
  if (!oc.STEPCAFControl_Reader || !oc.TDF_LabelSequence || !oc.datumleafLabelName) {
    fail('STEP_XCAF_READER_UNAVAILABLE', 'The bundled STEP assembly and presentation reader is unavailable.');
  }
  const owned = [];
  const shapes = [];
  const keep = value => { owned.push(value); return value; };
  const path = '/datumleaf-xcaf-' + crypto.randomUUID() + '.step';
  let released = false;
  let retainedDocument = null;
  const release = () => {
    if (released) return;
    released = true;
    for (const shape of shapes) dispose(shape);
    for (let index = owned.length - 1; index >= 0; index--) {
      if (owned[index] === retainedDocument) retainedDocument.DecrementRefCounter();
      dispose(owned[index]);
    }
    try { oc.FS.unlink(path); } catch {}
  };
  try {
    oc.FS.writeFile(path, bytes);
    const format = keep(new oc.TCollection_ExtendedString_2('XmlOcaf', true));
    const document = keep(new oc.TDocStd_Document(format));
    document.IncrementRefCounter();
    retainedDocument = document;
    const handle = keep(new oc.Handle_TDocStd_Document_2(document));
    const reader = keep(new oc.STEPCAFControl_Reader());
    reader.SetNameMode(true);
    reader.SetColorMode(true);
    reader.SetLayerMode(false);
    const status = reader.ReadFile(path);
    if (status !== oc.IFSelect_ReturnStatus.IFSelect_RetDone && status?.value !== oc.IFSelect_ReturnStatus.IFSelect_RetDone?.value) {
      fail('STEP_READER_REJECTED', 'The STEP reader rejected the source file.');
    }
    if (!(reader.NbRootsForTransfer() > 0)) fail('STEP_READER_REJECTED', 'The STEP file contains no transferable roots.');
    reader.SetSystemLengthUnit(1);
    const sourceUnits = studioStepSourceUnits(reader.SourceLengthUnits().split('\n'));
    const progress = keep(new oc.Message_ProgressRange_1());
    if (!reader.Transfer(handle, progress)) fail('STEP_READER_REJECTED', 'The STEP reader could not transfer the document.');
    const main = keep(document.Main());
    const shapeHandle = keep(oc.XCAFDoc_DocumentTool.ShapeTool(main));
    const colorHandle = keep(oc.XCAFDoc_DocumentTool.ColorTool(main));
    const shapeTool = shapeHandle.get();
    const colorTool = colorHandle.get();
    const definitions = new Map();
    const visiting = new Set();
    let occurrences = 0;
    let styledSubshapeCount = 0;

    const readColor = (value) => {
      const rgba = new oc.Quantity_ColorRGBA_1();
      try {
        for (const kind of [oc.XCAFDoc_ColorType.XCAFDoc_ColorSurf, oc.XCAFDoc_ColorType.XCAFDoc_ColorGen]) {
          if (!colorTool.GetColor_5(value, kind, rgba)) continue;
          const rgb = rgba.GetRGB();
          try {
            const linearRgb = [rgb.Red(), rgb.Green(), rgb.Blue()];
            const alpha = rgba.Alpha();
            if ([...linearRgb, alpha].some(channel => !Number.isFinite(channel) || channel < 0 || channel > 1)) {
              fail('STEP_INVALID_PRESENTATION', 'STEP contains an invalid colour value.');
            }
            return { linearRgb, alpha };
          } finally { dispose(rgb); }
        }
        return null;
      } finally { dispose(rgba); }
    };
    const getName = label => String(oc.datumleafLabelName(label) || '').trim();
    const visit = (label, depth) => {
      if (label.IsNull()) fail('STEP_MISSING_DEFINITION', 'STEP contains an empty component reference.');
      if (depth > 64) fail('STEP_HIERARCHY_DEPTH_LIMIT', 'STEP assembly nesting exceeds the supported limit.');
      const key = labelEntry(label);
      if (visiting.has(key)) fail('STEP_CYCLIC_HIERARCHY', 'STEP contains a cyclic assembly reference.');
      if (definitions.has(key)) return key;
      if (definitions.size >= limits.partDefinitions + limits.assemblyDefinitions) {
        fail('STEP_DEFINITION_LIMIT', 'STEP exceeds the project definition limit.');
      }
      if (oc.XCAFDoc_ShapeTool.IsExternRef(label)) {
        fail('STEP_EXTERNAL_REFERENCE_UNAVAILABLE', 'STEP references an external file that is not included in this import.');
      }
      visiting.add(key);
      const record = { key, name: getName(label), color: readColor(label), visible: colorTool.IsVisible(label) };
      definitions.set(key, record);
      if (oc.XCAFDoc_ShapeTool.IsAssembly(label)) {
        record.kind = 'assembly';
        record.occurrences = [];
        const components = keep(new oc.TDF_LabelSequence());
        if (!oc.XCAFDoc_ShapeTool.GetComponents(label, components, false) || !components.Length()) {
          fail('STEP_EMPTY_ASSEMBLY', 'STEP contains an assembly without transferable components.');
        }
        for (let index = 1; index <= components.Length(); index++) {
          if (++occurrences > limits.occurrences) fail('STEP_OCCURRENCE_LIMIT', 'STEP exceeds the stored component occurrence limit.');
          const component = keep(components.Value(index));
          const referred = keep(new oc.TDF_Label());
          if (!oc.XCAFDoc_ShapeTool.GetReferredShape(component, referred)) {
            fail('STEP_MISSING_DEFINITION', 'STEP contains an unresolved component definition.');
          }
          record.occurrences.push({ key: labelEntry(component), name: getName(component), definition: visit(referred, depth + 1),
            transform: locationMatrix(oc.XCAFDoc_ShapeTool.GetLocation(component)), color: readColor(component), visible: colorTool.IsVisible(component) });
        }
      } else {
        record.kind = 'part';
        const raw = oc.XCAFDoc_ShapeTool.GetShape_2(label);
        try {
          if (raw.IsNull()) fail('STEP_EMPTY_PART', 'STEP contains a part without transferable exact geometry.');
          record.shape = rc.cast(raw);
          shapes.push(record.shape);
        } finally { dispose(raw); }
        const subshapes = keep(new oc.TDF_LabelSequence());
        oc.XCAFDoc_ShapeTool.GetSubShapes(label, subshapes);
        record.subshapeStyles = [];
        for (let index = 1; index <= subshapes.Length(); index++) {
          const sublabel = keep(subshapes.Value(index));
          const style = readColor(sublabel);
          if (!style) continue;
          if (++styledSubshapeCount > 100000) fail('STEP_PRESENTATION_LIMIT', 'STEP exceeds the subshape presentation limit.');
          const subshape = keep(oc.XCAFDoc_ShapeTool.GetShape_2(sublabel));
          record.subshapeStyles.push({ shape: subshape, name: getName(sublabel), color: style });
        }
      }
      visiting.delete(key);
      return key;
    };
    const free = keep(new oc.TDF_LabelSequence());
    shapeTool.GetFreeShapes(free);
    if (!free.Length()) fail('STEP_EMPTY_DOCUMENT', 'STEP transferred no exact shape definitions.');
    const roots = [];
    for (let index = 1; index <= free.Length(); index++) {
      const label = keep(free.Value(index));
      if (oc.XCAFDoc_ShapeTool.IsReference(label)) {
        const referred = keep(new oc.TDF_Label());
        if (!oc.XCAFDoc_ShapeTool.GetReferredShape(label, referred)) fail('STEP_MISSING_DEFINITION', 'STEP root has an unresolved definition.');
        roots.push({ key: labelEntry(label), name: getName(label), definition: visit(referred, 0),
          transform: locationMatrix(oc.XCAFDoc_ShapeTool.GetLocation(label)), color: readColor(label), visible: colorTool.IsVisible(label) });
      } else {
        roots.push({ key: labelEntry(label), name: getName(label), definition: visit(label, 0), transform: identity(), color: null, visible: colorTool.IsVisible(label) });
      }
    }
    return { definitions, roots, ...sourceUnits, dispose: release };
  } catch (error) {
    release();
    throw error;
  }
}
