export const STUDIO_FEATURE_DIAGNOSIS_SCHEMA = 'partmode.feature-diagnosis/v1';

const clone = (value) => JSON.parse(JSON.stringify(value));
const boundedText = (value, fallback = '', max = 600) => {
  const text = String(value ?? fallback).trim();
  return (text || fallback).slice(0, max);
};
const stableToken = (value) => boundedText(value, 'unknown', 160).replace(/[^A-Za-z0-9_.:-]+/g, '-');

function projectEntities(project) {
  const features = new Map();
  const bodies = new Map();
  const mates = new Map();
  const occurrences = new Map();
  const sketches = new Map();
  const parameters = new Map();
  for (const parameter of project?.parameters || []) parameters.set(parameter.name, parameter);
  for (const part of project?.partDefinitions || []) {
    for (const feature of part.features || []) features.set(feature.id, { ...feature, partId: part.id });
    for (const body of part.bodies || []) bodies.set(body.id, { ...body, partId: part.id });
    for (const sketch of part.sketches || []) sketches.set(sketch.id, { ...sketch, partId: part.id });
    for (const parameter of part.parameters || []) parameters.set(parameter.name, parameter);
  }
  for (const assembly of project?.assemblyDefinitions || []) {
    for (const mate of assembly.mates || []) mates.set(mate.id, { ...mate, assemblyId: assembly.id });
    for (const occurrence of assembly.occurrences || []) occurrences.set(occurrence.id, { ...occurrence, assemblyId: assembly.id });
  }
  return { features, bodies, mates, occurrences, sketches, parameters };
}

function entityFor(record, entities) {
  if (record.mateId) {
    const mate = entities.mates.get(record.mateId);
    return { kind: 'mate', id: record.mateId, label: mate?.name || record.mateId, type: mate?.type || 'mate' };
  }
  if (record.featureId) {
    const feature = entities.features.get(record.featureId);
    return { kind: 'feature', id: record.featureId, label: feature?.name || record.featureId, type: feature?.type || record.featureType || 'feature' };
  }
  if (record.bodyId) {
    const localBodyId = String(record.bodyId).includes(':') ? String(record.bodyId).split(':').at(-1) : record.bodyId;
    const body = entities.bodies.get(record.bodyId) || entities.bodies.get(localBodyId);
    return { kind: 'body', id: record.bodyId, label: body?.name || record.bodyId, type: body?.kind || record.featureType || 'body' };
  }
  return { kind: 'document', id: 'active-document', label: 'Active document', type: record.featureType || 'document' };
}

const valueLabels = Object.freeze({
  h: 'Height', r: 'Radius', t: 'Wall thickness', angle: 'Angle', thickness: 'Thickness', through: 'Through all',
  operation: 'Operation', side: 'Split side', orientation: 'Orientation', twistAngle: 'Twist angle',
});

function addInput(target, seen, input) {
  const key = input.kind + ':' + input.label + ':' + String(input.value ?? input.entity?.kind + ':' + input.entity?.id);
  if (seen.has(key) || target.length >= 16) return;
  seen.add(key);
  target.push(input);
}

function featureInputs(feature, entities) {
  if (!feature) return [];
  const inputs = [];
  const seen = new Set();
  for (const [key, label] of Object.entries(valueLabels)) {
    if (feature[key] !== undefined) {
      addInput(inputs, seen, { kind: 'value', label, value: clone(feature[key]) });
      if (typeof feature[key] === 'string') {
        for (const match of feature[key].matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) {
          const parameter = entities.parameters.get(match[0]);
          if (parameter) addInput(inputs, seen, { kind: 'value', label: 'Parameter ' + parameter.name, value: clone(parameter.value) });
        }
      }
    }
  }
  const reference = (label, kind, id) => {
    if (typeof id === 'string' && id) addInput(inputs, seen, { kind: 'reference', label, entity: { kind, id } });
  };
  reference('Source body', 'body', feature.sourceBodyId);
  reference('Profile sketch', 'sketch', feature.profileSketchId);
  reference('Path sketch', 'sketch', feature.pathSketchId);
  reference('Mirror plane', 'datum', feature.planeDatumId);
  for (const id of feature.sectionIds || []) reference('Section sketch', 'sketch', id);
  for (const id of feature.guideSketchIds || []) reference('Guide sketch', 'sketch', id);
  for (const id of feature.toolBodyIds || []) reference('Tool body', 'body', id);
  for (const id of feature.resultPolicy?.targetBodyIds || []) reference('Target body', 'body', id);
  for (const item of feature.inputRefs || []) reference(boundedText(item.signature?.role, 'Input reference', 80), item.ownerKind || 'entity', item.ownerId);
  if (Array.isArray(feature.faces)) addInput(inputs, seen, { kind: 'count', label: 'Selected faces', value: feature.faces.length });
  if (Array.isArray(feature.edges)) addInput(inputs, seen, { kind: 'count', label: 'Selected edges', value: feature.edges.length });
  if (feature.sketch?.shapes) addInput(inputs, seen, { kind: 'count', label: 'Profile shapes', value: feature.sketch.shapes.length });
  return inputs;
}

function mateInputs(mate) {
  if (!mate) return [];
  const inputs = [
    { kind: 'value', label: 'Mate type', value: mate.type },
    ...(mate.value !== undefined ? [{ kind: 'value', label: 'Mate value', value: clone(mate.value) }] : []),
  ];
  const ids = new Set();
  const collect = (value) => {
    if (typeof value === 'string' && value) ids.add(value);
    else if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === 'object') Object.entries(value).forEach(([key, item]) => {
      if (/occurrenceId$/i.test(key)) collect(item);
    });
  };
  collect(mate);
  for (const id of ids) inputs.push({ kind: 'reference', label: 'Component', entity: { kind: 'occurrence', id } });
  return inputs.slice(0, 16);
}

function categoryFor(record, entity) {
  const code = boundedText(record.code, '', 160).toUpperCase();
  const message = boundedText(record.message, '', 800).toLowerCase();
  const type = boundedText(entity.type || record.featureType, '', 80).toLowerCase();
  if (record.severity === 'warning' || /NO_EFFECT/.test(code) || /nothing was|outside the body/.test(message)) return 'no-effect';
  if (code === 'ASSEMBLY_CONVERGENCE_FAILED' || /convergen|iteration limit/.test(message)) return 'assembly-convergence';
  if (record.mateId || type === 'mate' || /mate|constraint.*conflict|redundant/.test(message)) return 'assembly-constraint';
  if (/TOPOLOGY|REFERENCE|PERSISTENT_NAME/.test(code) || /no longer exist|missing .*reference|could not resolve|persistent name/.test(message)) return 'lost-reference';
  if (/_INVALID|EXPRESSION|PARAMETER/.test(code) || /must be|invalid|positive|finite|out of range|unsupported input/.test(message)) return 'invalid-input';
  if (/source body|tool body|target body/.test(message) && /no valid|missing|does not exist/.test(message)) return 'upstream-dependency';
  if (record.stage === 'serialization' || /SERIALIZATION/.test(code)) return 'exact-publication';
  if (type === 'fillet' || type === 'chamfer') return 'edge-modifier';
  if (type === 'shell' || type === 'thicken') return 'wall-thickness';
  if (type === 'loft' || type === 'sweep' || type === 'revolve') return 'profile-path';
  if (type === 'boolean' || /boolean|intersect|subtract|union/.test(message)) return 'boolean-operation';
  if (type === 'pattern') return 'pattern-operation';
  return 'kernel-rebuild';
}

function guidance(category, entity) {
  const authoredType = boundedText(entity.type, 'feature', 80).replaceAll('-', ' ');
  const type = authoredType.charAt(0).toUpperCase() + authoredType.slice(1);
  const table = {
    'assembly-convergence': {
      headline: 'Assembly constraints did not converge',
      suggestions: ['Inspect the reported mate conflict set.', 'Suppress or edit the most recently added mate, then rebuild.', 'Remove duplicate constraints before adding another degree-of-freedom lock.'],
    },
    'assembly-constraint': {
      headline: 'A mate constraint is inconsistent',
      suggestions: ['Inspect the mate references and their current component geometry.', 'Suppress this mate to confirm the rest of the assembly solves.', 'Remove redundant or contradictory mates before rebuilding.'],
    },
    'lost-reference': {
      headline: 'A referenced entity can no longer be resolved',
      suggestions: ['Edit the feature and reselect the missing face, edge, sketch, datum, or body.', 'Repair the earliest failed upstream feature before this one.', 'Avoid accepting a replacement unless its persistent identity is unambiguous.'],
    },
    'invalid-input': {
      headline: type + ' has an invalid authored input',
      suggestions: ['Edit the highlighted values and use finite values inside the allowed range.', 'Check parameter expressions and units used by this feature.', 'Preview the repaired feature before applying it.'],
    },
    'upstream-dependency': {
      headline: type + ' is blocked by an upstream body',
      suggestions: ['Repair the source or tool body named in the exact kernel message first.', 'Confirm referenced bodies are unsuppressed and still produce valid solids.', 'Rebuild this feature after the upstream body is healthy.'],
    },
    'edge-modifier': {
      headline: type + ' could not produce a valid exact solid',
      suggestions: ['Try a smaller radius or distance.', 'Repair or reselect edges whose persistent references changed.', 'Move the modifier earlier in history if later geometry interrupts the selected chain.'],
    },
    'wall-thickness': {
      headline: type + ' could not produce valid walls',
      suggestions: ['Try a smaller wall thickness.', 'Reselect opening faces that still exist on the current body.', 'Apply the operation earlier in history before narrow details are added.'],
    },
    'profile-path': {
      headline: type + ' could not build from its profiles or path',
      suggestions: ['Check that required profiles are closed and non-self-intersecting.', 'Confirm the path meets the profile at the intended endpoint.', 'Remove duplicate or degenerate sections and rebuild.'],
    },
    'boolean-operation': {
      headline: 'Boolean inputs did not produce the requested result',
      suggestions: ['Confirm target and tool bodies are valid, visible exact solids.', 'Check that subtract/intersect bodies overlap.', 'Repair any earlier body failure before retrying the Boolean.'],
    },
    'pattern-operation': {
      headline: 'Pattern instances could not be generated',
      suggestions: ['Check count, spacing, angles, or curve parameters.', 'Confirm the source body remains valid and unsuppressed.', 'Reduce the instance set to isolate the first failing placement.'],
    },
    'exact-publication': {
      headline: 'Exact topology could not be published safely',
      suggestions: ['Repair the named feature or body before export.', 'Inspect topology diagnostics for an unnamed or ambiguous entity.', 'Do not use the displayed result as exact geometry until rebuild succeeds.'],
    },
    'no-effect': {
      headline: type + ' rebuilt but has no geometric effect',
      suggestions: ['Edit its placement or dimensions so it intersects the target body.', 'Suppress or delete the feature if the no-op is intentional.', 'Check pattern instances that fall outside the body.'],
    },
    'kernel-rebuild': {
      headline: type + ' could not rebuild',
      suggestions: ['Use the exact kernel message below as the repair boundary.', 'Edit this feature or repair the earliest failed upstream feature.', 'Undo the last edit if the intended inputs are no longer recoverable.'],
    },
  };
  return table[category];
}

function nestedDetails(record) {
  const details = [];
  for (const item of Array.isArray(record.diagnostics) ? record.diagnostics : []) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    details.push({
      code: boundedText(item.code, 'DETAIL', 160),
      severity: item.severity === 'warning' ? 'warning' : 'error',
      message: boundedText(item.message, 'No additional message.', 600),
    });
    if (details.length === 12) break;
  }
  return details;
}

function diagnosis(record, severity, index, entities) {
  const entity = entityFor(record, entities);
  const normalized = { ...record, severity };
  const category = categoryFor(normalized, entity);
  const guide = guidance(category, entity);
  const feature = entity.kind === 'feature' ? entities.features.get(entity.id) : null;
  const mate = entity.kind === 'mate' ? entities.mates.get(entity.id) : null;
  const code = boundedText(record.code, severity === 'warning' ? 'KERNEL_WARNING' : 'KERNEL_REBUILD_FAILED', 160);
  const inputs = featureInputs(feature, entities);
  if (mate) inputs.push(...mateInputs(mate));
  const conflictSet = Array.isArray(record.conflictSet)
    ? record.conflictSet.filter((id) => typeof id === 'string').slice(0, 30)
    : [];
  for (const mateId of conflictSet) inputs.push({ kind: 'reference', label: 'Conflict mate', entity: { kind: 'mate', id: mateId } });
  return {
    schema: STUDIO_FEATURE_DIAGNOSIS_SCHEMA,
    id: [severity, entity.kind, stableToken(entity.id), stableToken(code), index].join(':'),
    severity,
    category,
    code,
    stage: boundedText(record.stage, 'rebuild', 80),
    entity,
    headline: guide.headline,
    explanation: boundedText(record.message, 'The exact kernel did not provide a message.', 800),
    inputs: inputs.slice(0, 16),
    suggestions: guide.suggestions,
    details: nestedDetails(record),
    actions: [
      ...(entity.kind !== 'document' ? [{ kind: 'select', entity: { kind: entity.kind, id: entity.id } }] : []),
      ...((entity.kind === 'feature' && !['boolean', 'boolean-split-side', 'imported-step'].includes(feature?.type)) || entity.kind === 'mate'
        ? [{ kind: 'edit', entity: { kind: entity.kind, id: entity.id } }]
        : []),
      { kind: 'undo' },
    ],
  };
}

export function diagnoseStudioProject(project, input = {}) {
  const errors = Array.isArray(input.errors) ? input.errors : [];
  const warnings = Array.isArray(input.warnings) ? input.warnings : [];
  const pending = input.pending === true;
  const entities = projectEntities(project);
  const diagnoses = [
    ...errors.map((record, index) => diagnosis(record || {}, 'error', index, entities)),
    ...warnings.map((record, index) => diagnosis(record || {}, 'warning', index, entities)),
  ];
  return {
    schema: STUDIO_FEATURE_DIAGNOSIS_SCHEMA,
    status: errors.length ? 'failed' : pending ? 'checking' : warnings.length ? 'warning' : 'healthy',
    summary: { errors: errors.length, warnings: warnings.length, total: diagnoses.length },
    diagnoses,
  };
}

const zhGuidance = {
  'ambiguous-edge': [
    '無法辨識共用邊線', '多條邊線符合相同的參照，系統無法判定要使用哪一條。',
    '如果畫面沒有實體，先在前一個正常的特徵按「⏮」回溯。', '按「修復」重新選取一條邊線，再逐條加入其餘邊線。', '套用後，若已回溯，請再按一次「⏮」檢查完整模型。'
  ],
  'ambiguous-reference': [
    '幾何參照不明確', '重建後有多個幾何項目符合相同的參照。',
    '檢查最早出錯的特徵。', '重新選取要使用的面、邊線或頂點。', '確認預覽選中了正確位置再套用。'
  ],
  'lost-reference': [
    '找不到原本的參照', '模型變更後，系統無法對應原本選取的幾何項目。',
    '檢查前面的特徵是否已刪除、被抑制或重建失敗。', '編輯此特徵，重新選取所需的面、邊線、草圖、基準或實體。', '確認預覽位置正確再套用。'
  ],
  'edge-modifier': [
    '無法完成邊線加工', '依目前的選取和尺寸，無法建立有效的實體。',
    '減小圓角半徑或倒角距離。', '先選一條邊線，成功後再逐條加入。', '若後續特徵截斷了邊線，可將這一步移到該特徵之前。'
  ],
  'wall-thickness': [
    '無法建立指定壁厚', '目前的厚度或開口位置無法形成有效的壁面。',
    '減小厚度。', '重新選取開口面。', '必要時先建立薄殼，再加入細小特徵。'
  ],
  'profile-path': [
    '無法依輪廓建立特徵', '請檢查草圖輪廓、截面與路徑的連接方式。',
    '確認需要封閉的輪廓已接合，線段沒有自交。', '掃掠時請確認路徑端點與輪廓相接。', '移除重複或面積為零的截面再試一次。'
  ],
  'boolean-operation': [
    '布林運算失敗', '目前的實體組合無法產生指定的結果。',
    '確認目標和工具實體都能正常重建。', '差集或交集需要有重疊的體積。', '檢查選取順序與實體位置後再試一次。'
  ],
  'pattern-operation': [
    '無法建立陣列', '系統無法依目前設定產生所有副本。',
    '確認來源實體有效且未被抑制。', '檢查數量、間距、角度與路徑設定。', '減少副本數量，找出最先失敗的位置。'
  ],
  'assembly-convergence': [
    '組合件無法求解', '反覆計算後仍找不到符合全部配合條件的位置。',
    '檢查下方列出的衝突配合。', '暫時抑制最近加入的配合並重建。', '移除重複限制後再加入新的配合。'
  ],
  'assembly-constraint': [
    '組合件配合衝突', '目前無法同時滿足配合條件。',
    '確認配合所參照的面與軸仍存在。', '暫時抑制這個配合，確認其餘零件能否定位。', '移除重複或互相矛盾的限制後再重建。'
  ],
  'invalid-input': [
    '輸入值無效', '有尺寸、參數或公式不符合這項操作的要求。',
    '檢查輸入值的範圍。', '確認單位、參數名稱和公式正確。', '預覽修正結果後再套用。'
  ],
  'upstream-dependency': [
    '前面的實體尚未建立成功', '這項操作需要的來源或工具實體目前無效。',
    '先修復歷程中最早失敗的特徵。', '確認所需的實體未被抑制。', '來源實體恢復正常後，再重建此特徵。'
  ],
  'exact-publication': [
    '無法確認重建結果', '系統無法確認所有面、邊線和頂點的對應關係。',
    '檢查發生問題的特徵或實體。', '重新指定失效或不明確的參照。', '等重建成功後再量測或匯出。'
  ],
  'no-effect': [
    '操作未改變模型', '重建已完成，但這一步沒有改變目標幾何。',
    '檢查尺寸與位置，確認操作範圍碰到目標實體。', '若使用陣列，檢查副本是否落在實體外。', '若不需要這一步，可以抑制或刪除它。'
  ],
  'kernel-rebuild': [
    '模型重建失敗', '幾何核心無法完成這一步。',
    '從歷程中最早失敗的特徵開始檢查。', '檢查輸入尺寸、草圖和參照。', '必要時復原上一次修改。'
  ],
};

const zhTerms = {
  feature: '特徵', body: '實體', mate: '配合', occurrence: '零組件', document: '文件', datum: '基準', sketch: '草圖',
  fillet: '圓角', chamfer: '倒角', cut: '伸長除料', extrude: '伸長', shell: '薄殼', revolve: '旋轉', sweep: '掃掠',
  loft: '疊層', pattern: '陣列', boolean: '布林運算', thicken: '加厚', draft: '拔模', transform: '變換',
  surface: '曲面', thread: '螺紋', 'direct-edit': '直接編輯', 'boolean-split-side': '分割實體',
  'imported-step': '匯入實體', 'weld-bead': '焊道', 'active document': '目前文件',
  add: '合併', subtract: '除料', intersect: '交集', inside: '內側', outside: '外側', true: '是', false: '否',
  coincident: '重合', concentric: '同心', tangent: '相切', parallel: '平行', perpendicular: '垂直', fixed: '固定',
  slider: '滑移', revolute: '旋轉', distance: '距離', angle: '角度', 'path-normal': '路徑法向', 'minimum-twist': '最小扭轉',
  Height: '高度', Radius: '半徑', 'Wall thickness': '壁厚', Thickness: '厚度', 'Through all': '完全貫穿',
  Operation: '操作', 'Split side': '分割側', Orientation: '方向', 'Twist angle': '扭轉角度',
  'Source body': '來源實體', 'Target body': '目標實體', 'Tool body': '工具實體', 'Profile sketch': '輪廓草圖',
  'Path sketch': '路徑草圖', 'Mirror plane': '鏡射平面', 'Section sketch': '截面草圖', 'Guide sketch': '導引草圖',
  'Input reference': '輸入參照', 'Selected faces': '已選面數', 'Selected edges': '已選邊線數', 'Profile shapes': '輪廓數量',
  'Mate type': '配合類型', 'Mate value': '配合值', Component: '零組件', 'Conflict mate': '衝突配合',
  target: '目標', tool: '工具', source: '來源', profile: '輪廓', path: '路徑', axis: '軸', 'support-face': '支撐面',
};

function zhTerm(text, fallback = text) {
  const value = String(text ?? '');
  for (const key of [value, value.toLowerCase()]) if (Object.hasOwn(zhTerms, key)) return zhTerms[key];
  return fallback;
}

function zhCategory(record) {
  const message = record.explanation || record.message || '';
  if (/ambiguous shared edges|edge candidates matched/i.test(message)) return 'ambiguous-edge';
  if (/AMBIGUOUS|AMBIGUITY/.test(record.code || '') || /ambiguous|multiple exact candidates/i.test(message)) return 'ambiguous-reference';
  return record.category || categoryFor(record, record.entity || {});
}

export function chineseFailure(record) {
  if (typeof record === 'string') record = { message: record };
  const text = String(record.explanation || record.message || '').trim();
  const kind = zhCategory(record);
  if (kind === 'ambiguous-edge' && /CIRCLE,\s*CIRCLE/i.test(text)) return '有多條圓形邊線符合相同的參照，無法唯一辨識。請先選一條邊線再逐條加入。';
  if (kind.startsWith('ambiguous-')) return zhGuidance[kind][1];
  const parameter = text.match(/unknown parameter ["']([^"']+)["']/i);
  if (parameter) return '找不到參數「' + parameter[1] + '」，請檢查名稱和引用它的公式。';
  if (/cyclic parameter|circular dependency/i.test(text)) return '參數或特徵互相引用，請解除循環參照。';
  if (/above zero|must be positive|greater than zero|too small/i.test(text)) return '尺寸必須大於零，請檢查數值或公式的計算結果。';
  if (/no longer exist|stale reference|missing.*reference|could not resolve/i.test(text)) return zhGuidance['lost-reference'][1];
  if (/not intersect|do not overlap|outside the body|nothing was cut/i.test(text)) return '操作範圍沒有碰到目標實體，請檢查位置、方向和深度。';
  if (/tangent.chain/i.test(text)) return '無法沿相切邊線完成操作，請關閉相切連鎖並逐條選取邊線。';
  if (/volume integration/i.test(text)) return '體積計算未達所需精度，請檢查細小特徵或重疊的幾何。';
  if (/exactly one|single solid|connected solid/i.test(text)) return '結果必須是一個連通的有效實體，請檢查是否有分離或僅相切的部分。';
  if (/smaller radius|refused this (fillet|chamfer)/i.test(text)) return '無法完成邊線加工。請減小尺寸或減少同時選取的邊線。';
  if (/not a number|must be finite|expected a number|unexpected token|invalid expression/i.test(text)) return '請檢查數值、運算符號與括號是否正確。';
  if (/constraint.*conflict|inconsistent constraint/i.test(text)) return '約束條件互相衝突，請檢查最近加入的尺寸與約束。';
  if (/cancelled|canceled/i.test(text)) return '操作已取消。';
  if (/timed out|timeout|time limit/i.test(text)) return '計算逾時，請減少一次處理的項目後再試。';
  if (/^[\u3400-\u9fff]/u.test(text)) return text;
  return zhGuidance[kind]?.[1] || zhGuidance['kernel-rebuild'][1];
}

export function chineseDiagnosis(diagnostic, project) {
  const [headline, , ...suggestions] = zhGuidance[zhCategory(diagnostic)];
  const entities = projectEntities(project);
  const name = (kind, id, label) => {
    const table = { body: entities.bodies, sketch: entities.sketches, feature: entities.features, mate: entities.mates, occurrence: entities.occurrences }[kind];
    const value = table?.get(id)?.name || label || id;
    return zhTerm(value, String(value).replace(/^Body (\d+)$/, '實體 $1'));
  };
  const { kind, id, label } = diagnostic.entity;
  const inputs = diagnostic.inputs.filter(input => {
    if (!input.entity || !['target', 'source', 'tool'].includes(input.label)) return true;
    return !diagnostic.inputs.some(other => other.label.toLowerCase() === input.label + ' body'
      && other.entity?.kind === input.entity.kind && other.entity.id === input.entity.id);
  }).map(input => {
    const key = input.label;
    const title = key.startsWith('Parameter ') ? '參數 ' + key.slice(10) : zhTerm(key, input.entity ? zhTerm(input.entity.kind, '參照') : key);
    const unit = typeof input.value !== 'number' ? '' : ['Height', 'Radius', 'Thickness', 'Wall thickness'].includes(key) ? ' mm'
      : ['Angle', 'Twist angle'].includes(key) ? '°' : '';
    const value = input.entity ? name(input.entity.kind, input.entity.id) :
      input.value == null ? '未指定' : zhTerm(input.value) + unit;
    return title + '　' + value;
  });
  return { headline, explanation: chineseFailure(diagnostic), suggestions, inputs, entity: name(kind, id, label) + ' · ' + zhTerm(kind) };
}
