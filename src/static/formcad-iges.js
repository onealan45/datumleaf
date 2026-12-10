const units = Object.freeze({
  1: ['in', 25.4], 2: ['mm', 1], 4: ['ft', 304.8], 5: ['mi', 1609344],
  6: ['m', 1000], 7: ['km', 1000000], 8: ['mil', 0.0254], 9: ['um', 0.001],
  10: ['cm', 10], 11: ['uin', 0.0000254],
});
const nameFlags = Object.freeze({ INCH: 1, IN: 1, MM: 2, FT: 4, MI: 5, M: 6, KM: 7, MIL: 8, UM: 9, CM: 10, UIN: 11 });
function fail(code, message) { const error = new Error(message); error.code = code; throw error; }

// OCCT 7.6.2 IGESData_GlobalSection parameters 13–15 and
// IGESData_BasicEditor::UnitNameFlag / UnitFlagValue define this mapping.
export function formcadIgesMetadata(bytes) {
  const text = new TextDecoder('latin1').decode(bytes);
  const lines = text.split(/\r?\n/).filter(line => line.trim());
  if (!lines.length || lines.some(line => line.length !== 80 || !/^[SGDPT]$/.test(line[72]) || !/^\s*\d+$/.test(line.slice(73)))) {
    fail('IGES_RECORD_INVALID', 'IGES 必須是完整的 80 欄文字記錄；不接受二進位或損毀的記錄。');
  }
  const globals = lines.filter(line => line[72] === 'G');
  if (!globals.length || globals.length > 2048 || !lines.some(line => line[72] === 'T')) {
    fail('IGES_GLOBAL_INVALID', 'IGES 缺少完整的 Global 或 Terminate 區段。');
  }
  const data = globals.map(line => line.slice(0,72)).join('');
  const first = /^\s*1[Hh](.)/.exec(data);
  const separator = first ? first[1] : data.trimStart()[0] === ',' ? ',' : null;
  if (!separator || /[\w\s]/.test(separator)) fail('IGES_GLOBAL_INVALID', 'IGES 參數分隔符無法辨識。');
  let end = ';', offset = 0, terminated = false;
  const fields = [];
  while (offset < data.length && fields.length < 64) {
    while (data[offset] === ' ') offset++;
    const hollerith = /^(\d+)[Hh]/.exec(data.slice(offset));
    let value;
    if (hollerith) {
      const size = Number(hollerith[1]); offset += hollerith[0].length;
      if (!Number.isSafeInteger(size) || size > 131072 || offset + size > data.length) fail('IGES_GLOBAL_INVALID', 'IGES Hollerith 字串長度無效。');
      value = data.slice(offset, offset + size); offset += size;
      while (data[offset] === ' ') offset++;
    } else {
      const start = offset;
      while (offset < data.length && data[offset] !== separator && data[offset] !== end) offset++;
      value = data.slice(start, offset).trim();
    }
    fields.push(value);
    if (fields.length === 2 && value) {
      if (value.length !== 1 || value === separator || /[\w\s]/.test(value)) fail('IGES_GLOBAL_INVALID', 'IGES 記錄分隔符無效。');
      end = value;
    }
    if (data[offset] === end) { terminated = true; break; }
    if (data[offset] !== separator) fail('IGES_GLOBAL_INVALID', 'IGES Global 參數未正確分隔。');
    offset++;
  }
  if (!terminated || fields.length < 15) fail('IGES_GLOBAL_INVALID', 'IGES Global 單位參數不完整。');
  const modelScale = fields[12] === '' ? 1 : Number(fields[12].replace(/[Dd]/g, 'E'));
  if (!Number.isFinite(modelScale) || modelScale !== 1) {
    fail('IGES_MODEL_SCALE_UNSUPPORTED', 'IGES model scale 必須為 1；請從來源 CAD 以實際模型尺度重新匯出，避免尺寸誤讀。');
  }
  const declaredFlag = /^\d+$/.test(fields[13]) ? Number(fields[13]) : fields[13] === '' ? 0 : NaN;
  const declaredName = fields[14].trim();
  const nameFlag = nameFlags[declaredName];
  const flag = [0,3].includes(declaredFlag) ? nameFlag : declaredFlag;
  if (!units[flag] || (declaredName && (!nameFlag || nameFlag !== flag))) {
    fail('IGES_UNITS_UNRESOLVED', 'IGES 單位缺漏、未知或宣告互相衝突。請明確以毫米、英吋或標準長度單位重新匯出。');
  }
  return { sourceUnits: units[flag][0], sourceUnitScaleToMm: units[flag][1], targetUnits: 'mm',
    sourceUnitFlag: declaredFlag, effectiveUnitFlag: flag, sourceUnitName: declaredName,
    unitRecoveredFromName: [0,3].includes(declaredFlag), modelScale };
}

function requireBindings(oc) {
  if (!oc.IGESControl_Reader_1 || !oc.IGESControl_Writer_2) {
    fail('IGES_KERNEL_UNAVAILABLE', '此幾何核心未包含 IGES 讀寫器。請使用包含 IGES 核心的 Datumleaf 版本。');
  }
}

function withPolicy(oc, action) {
  requireBindings(oc);
  const initializer = new oc.IGESControl_Reader_1(); initializer.delete();
  const keys = ['xstep.cascade.unit', 'read.stdsameparameter.mode', 'read.iges.onlyvisible'];
  if (!keys.every(key => oc.Interface_Static.IsPresent(key))) fail('IGES_POLICY_UNAVAILABLE', 'IGES 毫米與讀取原則未初始化。');
  const previous = [oc.Interface_Static.CVal(keys[0]), oc.Interface_Static.IVal(keys[1]), oc.Interface_Static.IVal(keys[2])];
  let result;
  try {
    if (!oc.Interface_Static.SetCVal(keys[0], 'MM') || !oc.Interface_Static.SetIVal(keys[1], 1)) fail('IGES_POLICY_UNAVAILABLE', 'IGES 讀取器無法採用毫米單位。');
    result = action();
    return result;
  } finally {
    const restored = [oc.Interface_Static.SetCVal(keys[0], previous[0]), oc.Interface_Static.SetIVal(keys[1], previous[1]), oc.Interface_Static.SetIVal(keys[2], previous[2])];
    if (!restored.every(Boolean)) {
      result?.delete?.();
      fail('IGES_POLICY_RESTORE_FAILED', 'IGES 讀寫原則無法還原，請重新開啟此檔案。');
    }
  }
}

export function readFormcadIges(rc, bytes) {
  const metadata = formcadIgesMetadata(bytes), oc = rc.getOC();
  const shape = withPolicy(oc, () => {
    const path = '/datumleaf-import-' + crypto.randomUUID() + '.igs';
    const reader = new oc.IGESControl_Reader_1(), progress = new oc.Message_ProgressRange_1();
    let raw;
    try {
      reader.SetReadVisible(false);
      oc.FS.writeFile(path, bytes);
      if (reader.ReadFile(path).value !== oc.IFSelect_ReturnStatus.IFSelect_RetDone.value) fail('IGES_READER_REJECTED', 'IGES 讀取器拒絕此檔案。');
      if (!(reader.TransferRoots(progress) > 0) || reader.NbShapes() < 1) fail('IGES_EMPTY_GEOMETRY', 'IGES 沒有可轉換的幾何。');
      raw = reader.OneShape();
      if (raw.IsNull()) fail('IGES_EMPTY_GEOMETRY', 'IGES 未產生精確 B-rep 幾何。');
      return rc.cast(raw);
    } finally {
      raw?.delete(); reader.delete(); progress.delete();
      if (oc.FS.analyzePath(path).exists) oc.FS.unlink(path);
    }
  });
  return { shape, metadata };
}

export function writeFormcadIges(rc, shapes) {
  const oc = rc.getOC();
  return withPolicy(oc, () => {
    const path = '/datumleaf-export-' + crypto.randomUUID() + '.igs';
    const writer = new oc.IGESControl_Writer_2('MM', 1), progress = new oc.Message_ProgressRange_1();
    try {
      if (!shapes.length) fail('IGES_EMPTY_GEOMETRY', '請選取至少一個有效的實體或曲面。');
      for (const shape of shapes) if (!writer.AddShape(shape.wrapped, progress)) fail('IGES_WRITER_REJECTED', 'IGES 無法轉換所選幾何，未產生部分匯出。');
      writer.ComputeModel();
      if (!writer.Write_2(path, false)) fail('IGES_WRITE_FAILED', 'IGES 寫入失敗。');
      const bytes = oc.FS.readFile(path);
      if (formcadIgesMetadata(bytes).sourceUnits !== 'mm') fail('IGES_OUTPUT_UNITS_INVALID', 'IGES 輸出沒有明確宣告毫米。');
      return new Blob([bytes], { type: 'model/iges' });
    } finally {
      writer.delete(); progress.delete();
      if (oc.FS.analyzePath(path).exists) oc.FS.unlink(path);
    }
  });
}

export function separateFormcadIgesBodies(rc, source, limit = 1000) {
  const oc = rc.getOC(), bodies = [], covered = new Map();
  const retained = [];
  const dispose = shape => { try { shape.delete(); } catch {} };
  const hash = shape => shape.HashCode(2147483647);
  const contains = shape => (covered.get(hash(shape)) || []).some(entry => entry.IsSame(shape));
  const retain = shape => {
    const key = hash(shape);
    if (!covered.has(key)) covered.set(key, []);
    if (!contains(shape)) { const copy = shape.clone(); retained.push(copy); covered.get(key).push(copy); }
  };
  function add(shape, kind) {
    if (bodies.length >= limit) { dispose(shape); fail('IGES_BODY_LIMIT', 'IGES 超過 ' + limit + ' 個精確實體／曲面資源上限。'); }
    bodies.push({ shape, kind });
    retain(shape.wrapped);
    for (const type of ['shell', 'face', 'edge', 'vertex']) {
      for (const item of rc.iterTopo(shape.wrapped, type)) { try { retain(item); } finally { item.delete(); } }
    }
  }
  try {
    for (const [type, kind] of [['solid','solid'], ['shell','surface'], ['face','surface']]) {
      const rootType = oc.TopAbs_ShapeEnum['TopAbs_' + type.toUpperCase()].value;
      const candidates = source.wrapped.ShapeType().value === rootType ? [source.wrapped.clone()] : rc.iterTopo(source.wrapped, type);
      for (const item of candidates) {
        try { if (!contains(item)) add(rc.cast(item), kind); } finally { item.delete(); }
      }
    }
    if (!bodies.length) fail('IGES_EMPTY_GEOMETRY', 'IGES 不包含可用的實體或曲面。');
    for (const type of ['face', 'edge', 'vertex']) {
      for (const item of rc.iterTopo(source.wrapped, type)) {
        try { if (!contains(item)) fail('IGES_FREE_GEOMETRY_UNSUPPORTED', 'IGES 含有獨立線段或點。請先在來源 CAD 分離這些幾何，避免匯入時遺失資料。'); }
        finally { item.delete(); }
      }
    }
    return bodies;
  } catch (error) { bodies.forEach(item => dispose(item.shape)); throw error; }
  finally { retained.forEach(dispose); }
}
