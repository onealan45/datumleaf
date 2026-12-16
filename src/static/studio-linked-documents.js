import { prepareStudioV5Project, STUDIO_V5_PROJECT_LIMITS as limits } from './studio-project-v5.js';
import {
  collectImportedAppearanceIds,
  collectImportedOwnedIds,
  createStudioV5AssemblyFromPart,
  remapImportedIds,
  studioV5RootAssembly,
} from './studio-v5-runtime-document.js';
import { studioV5IdentityMatrix, studioV5MultiplyMatrices, studioV5RotationMatrix } from './studio-v5-assembly.js';
import { studioSha256BytesHex, studioSha256TextHex } from './studio-sha256.js';
import { safePath } from './studio-linked-storage.js';
import { resolveStudioExternalSketchPart } from './studio-external-sketch.js';
import { studioSheetMetalBendEdgeName, studioSheetMetalCapFaceName, studioSheetMetalSideFaceName } from './studio-sheet-metal.js';

const PART = 'datumleaf.part/v1';
const ASSEMBLY = 'datumleaf.assembly/v1';
const MAX_TOTAL_BYTES = 256 * 1024 * 1024;
const storedParts = new WeakMap();
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(value);
const unique = prefix => prefix + globalThis.crypto.randomUUID();
const scopedId = (prefix, fileId, key) => prefix + studioSha256TextHex(JSON.stringify([fileId, key])).slice(0, 32);
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const indexById = entries => new Map(entries.map(entry => [entry.id, entry]));

function checkBytes(size, limit = limits.fileBytes) {
  if (!size || size > limit) {
    fail('LIMIT_FILE_BYTES', '檔案不可空白，單檔上限為 160 MiB，總大小上限為 256 MiB。');
  }
}

function encode(value) {
  const bytes = encoder.encode(JSON.stringify(value));
  checkBytes(bytes.byteLength);
  return bytes;
}

function checkedSize(bytes) {
  if (!(bytes instanceof Uint8Array)) fail('INVALID_FILE', '請選擇有效的零件或組合件檔。');
  checkBytes(bytes.byteLength);
  return bytes.byteLength;
}

function decode(bytes) {
  checkedSize(bytes);
  try {
    return JSON.parse(decoder.decode(bytes));
  } catch {
    fail('INVALID_JSON', '檔案不是有效的 UTF-8 JSON。');
  }
}

function fileNameKey(name) {
  if (!safePath(name).toLowerCase().endsWith('.dpart')) {
    fail('BAD_LINK', '零件連結必須指向專案內的 .dpart 檔案。');
  }
  return name.normalize('NFC').toUpperCase();
}

function availableFileName(name, reserved = new Map()) {
  const base = '零件-' + name.replace(/[<>:"/\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/gu, '_').replace(/[. ]+$/g, '');
  let fileName = base + '.dpart';
  const key = fileNameKey(fileName);
  let n = reserved.get(key) || 2;
  while (reserved.has(fileNameKey(fileName))) fileName = base + '-' + n++ + '.dpart';
  reserved.set(key, n);
  reserved.set(fileNameKey(fileName), 2);
  return fileName;
}

function standalone(document, fileId) {
  if (!id(fileId) || document?.rootDocument?.kind !== 'part'
      || document.partDefinitions?.length !== 1 || document.assemblyDefinitions?.length !== 0) {
    fail('BAD_PART', '零件檔必須有固定識別碼，且只能包含一個可獨立編輯的零件。');
  }
  return prepareStudioV5Project(document);
}

function partEnvelope(bytes) {
  const value = decode(bytes);
  if (value?.format !== PART || !id(value.fileId) || value.document?.projectId !== value.fileId) {
    fail('BAD_PART', '這不是有效的 Datumleaf 零件檔，或檔案與專案識別碼不符。');
  }
  return value;
}

export function partFileId(bytes) {
  return partEnvelope(bytes).fileId;
}

export function readPart(bytes) {
  const value = partEnvelope(bytes);
  return { fileId: value.fileId, document: standalone(value.document, value.fileId) };
}

function encodePart(document, fileId = unique('file-')) {
  const source = standalone(document, fileId);
  source.projectId = fileId;
  return { source, fileId, bytes: encode({ format: PART, fileId, document: source }) };
}

export function writePart(document, fileId) {
  const output = encodePart(document, fileId);
  return { fileId: output.fileId, bytes: output.bytes };
}

function validateLinks(links) {
  if (!Array.isArray(links) || links.length > limits.partDefinitions) fail('BAD_LINK', '組合件零件清單無效或超過數量上限。');
  const parts = new Set(), files = new Set(), names = new Set();
  for (const link of links) {
    if (!id(link?.partId) || !id(link.fileId) || !id(link.sourcePartId)
        || !['project', 'part'].includes(link.scope)
        || typeof link.name !== 'string' || !link.name.trim() || link.name.length > 200
        || typeof link.hash !== 'string' || !/^[a-f0-9]{64}$/.test(link.hash)) {
      fail('BAD_LINK', '零件連結缺少有效的識別碼、名稱或 SHA-256。');
    }
    const name = fileNameKey(link.fileName);
    if (names.has(name) || parts.has(link.partId) || files.has(link.fileId)) fail('DUPLICATE_LINK', '組合件中有重複的零件、檔案識別碼或檔名。');
    names.add(name);
    parts.add(link.partId);
    files.add(link.fileId);
    if (!Array.isArray(link.ids)) fail('BAD_LINK', '缺少零件識別碼對照表。');
    const local = new Set(), target = new Set();
    for (const pair of link.ids) {
      if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(id) || local.has(pair[0]) || target.has(pair[1])) {
        fail('BAD_LINK', '零件識別碼對照表重複或無效。');
      }
      local.add(pair[0]);
      target.add(pair[1]);
    }
    if ((new Map(link.ids).get(link.sourcePartId) ?? link.sourcePartId) !== link.partId) fail('BAD_LINK', '零件定義與來源不符。');
    if (link.projections !== undefined) {
      if (!Array.isArray(link.projections) || link.projections.length > limits.sketchEntities) fail('BAD_LINK', '外部投影清單無效。');
      const sketches = new Set();
      for (const entry of link.projections) {
        if (!id(entry?.sketchId) || sketches.has(entry.sketchId) || !entry.reference || !/^[a-f0-9]{64}$/.test(entry.hash)) {
          fail('BAD_LINK', '外部投影參照重複或無效。');
        }
        sketches.add(entry.sketchId);
      }
    }
  }
  return parts;
}

function validateManifest(manifest) {
  const project = manifest?.document;
  const root = project?.rootDocument;
  if (manifest?.format !== ASSEMBLY || root?.kind !== 'assembly' || project.schemaVersion !== 5
      || !id(project.projectId) || 'partDefinitions' in project || 'partConfigurationSets' in project
      || !['mm', 'in'].includes(project.units) || typeof project.name !== 'string' || !project.name.trim() || project.name.length > 200
      || !Array.isArray(project.assemblyDefinitions) || project.assemblyDefinitions.length > limits.assemblyDefinitions
      || !Array.isArray(project.parameters) || project.parameters.length > limits.parameters
      || !Array.isArray(manifest.keys) || manifest.keys.length !== Object.keys(project).length + 2
      || !manifest.keys.every(key => key === 'partDefinitions' || key === 'partConfigurationSets' || Object.hasOwn(project, key))
      || new Set(manifest.keys).size !== manifest.keys.length) {
    fail('BAD_ASSEMBLY', '組合件檔的根文件或版本無效。');
  }
  const parts = validateLinks(manifest.links);
  const assemblies = new Set(), occurrences = new Set();
  for (const assembly of project.assemblyDefinitions) {
    if (!id(assembly?.id) || assemblies.has(assembly.id) || !Array.isArray(assembly.occurrences)
        || assembly.occurrences.length > limits.occurrences || !Array.isArray(assembly.mates)) {
      fail('BAD_ASSEMBLY', '組合件定義重複、缺漏或超過上限。');
    }
    assemblies.add(assembly.id);
  }
  if (!assemblies.has(root.assemblyId)) fail('BAD_ASSEMBLY', '找不到主組合件。');
  for (const assembly of project.assemblyDefinitions) {
    for (const occurrence of assembly.occurrences) {
      const ref = occurrence?.definition;
      if (!id(occurrence?.id) || occurrences.has(occurrence.id) || occurrences.size >= limits.occurrences
          || !(ref?.kind === 'part' ? parts.has(ref.partId) : ref?.kind === 'assembly' && assemblies.has(ref.assemblyId))
          || !Array.isArray(occurrence.baseTransform) || occurrence.baseTransform.length !== 16
          || !occurrence.baseTransform.every(Number.isFinite)) {
        fail('BAD_ASSEMBLY', '組合件中的元件位置或來源無效。');
      }
      occurrences.add(occurrence.id);
    }
  }
  for (const key of ['materials', 'resources']) {
    const order = manifest.order?.[key];
    if (!Array.isArray(order) || order.length > limits[key] || !order.every(id) || new Set(order).size !== order.length
        || !Array.isArray(project[key]) || project[key].length > limits[key]
        || !project[key].every(entry => id(entry?.id)) || indexById(project[key]).size !== project[key].length) {
      fail('BAD_ASSEMBLY', '組合件的材料或資源順序無效。');
    }
  }
  return manifest;
}

export function readAssembly(bytes) {
  return validateManifest(decode(bytes));
}

function validateAssemblyAppearances(project) {
  const ids = new Set();
  if (project.rootDocument.kind !== 'assembly') return ids;
  if (project.metadata?.defaultAppearanceId) ids.add(project.metadata.defaultAppearanceId);
  for (const assembly of project.assemblyDefinitions) {
    for (const occurrence of assembly.occurrences) if (occurrence.appearanceOverrideId) ids.add(occurrence.appearanceOverrideId);
  }
  const finishes = new Map();
  for (const material of project.materials) {
    const key = material.appearanceId;
    if (!ids.has(key)) continue;
    const finish = JSON.stringify(material.extensions?.studioAppearance);
    if (finishes.has(key) && finishes.get(key) !== finish) {
      fail('LINK_CONFLICT', '共用外觀「' + key + '」有不同版本，請先統一內容或改用獨立識別碼。');
    }
    finishes.set(key, finish);
  }
  for (const key of ids) {
    if (!finishes.has(key)) fail('MISSING_REFERENCE', '找不到組合件使用的外觀「' + key + '」。');
  }
  return ids;
}

function partition(document) {
  const { partDefinitions, partConfigurationSets, ...header } = document;
  const configurations = new Map(partConfigurationSets.map(set => [set.partId, set]));
  const materials = indexById(document.materials), resources = indexById(document.resources);
  const byAppearance = new Map();
  for (const material of materials.values()) {
    if (!material.appearanceId) continue;
    if (!byAppearance.has(material.appearanceId)) byAppearance.set(material.appearanceId, []);
    byAppearance.get(material.appearanceId).push(material.id);
  }
  const ownedMaterials = new Set(), ownedResources = new Set();
  const bundles = partDefinitions.map(part => {
    const materialIds = new Set(part.bodies.map(body => body.materialId).filter(Boolean));
    const defaultMaterial=part.extensions?.datumleafMaterial?.materialId;
    if(defaultMaterial)materialIds.add(defaultMaterial);
    for (const appearance of collectImportedAppearanceIds(part)) {
      for (const materialId of byAppearance.get(appearance) || []) materialIds.add(materialId);
    }
    const resourceIds = new Set(part.features.filter(feature => feature.type === 'imported-step').map(feature => feature.extensions.studioImportedStep.resourceId));
    for (const key of materialIds) ownedMaterials.add(key);
    for (const key of resourceIds) ownedResources.add(key);
    return {
      part,
      materials: [...materialIds].map(key => materials.get(key)),
      resources: [...resourceIds].map(key => resources.get(key)),
      configurationSet: configurations.get(part.id) ?? null,
    };
  });
  const appearances = validateAssemblyAppearances(header);
  const meshes = new Set(header.extensions?.meshReferences?.map(mesh => mesh.resourceId));
  header.materials = header.materials.filter(entry => !ownedMaterials.has(entry.id) || appearances.has(entry.appearanceId));
  header.resources = header.resources.filter(entry => !ownedResources.has(entry.id) || meshes.has(entry.id));
  return { header, bundles, order: { materials: [...materials.keys()], resources: [...resources.keys()] } };
}

function remapBundle(bundle, ids) {
  if (!ids.size || [...ids].every(([local, target]) => local === target)) return bundle;
  const mapped = remapImportedIds(bundle, ids);
  const resources = indexById(mapped.resources);
  for (const feature of mapped.part.features) {
    const imported = feature.extensions?.studioImportedStep;
    if (imported?.topologyRegistry?.schema) {
      const reference = imported.topologyRegistry;
      const registry = resources.get(imported.resourceId)?.extensions?.studioImportedStep?.topologyRegistry;
      if (registry?.schema !== reference.schema || registry.version !== reference.version || registry.registryId !== reference.registryId) {
        fail('LINK_CONFLICT', '「' + feature.name + '」的幾何資源與拓樸參照不一致，請重新選擇來源零件。');
      }
    }
    const sheet = feature.extensions?.sheetMetal;
    if (sheet?.kind !== 'edge-flange') continue;
    const { baseFeatureId, segmentIndex, side } = sheet;
    sheet.edgeName = studioSheetMetalBendEdgeName(baseFeatureId, segmentIndex, side);
    sheet.sheetFaceName = studioSheetMetalCapFaceName(baseFeatureId, side);
    sheet.attachmentFaceName = studioSheetMetalSideFaceName(baseFeatureId, segmentIndex);
    const names = new Map([['bend-edge', sheet.edgeName], ['sheet-face', sheet.sheetFaceName], ['attachment-face', sheet.attachmentFaceName]]);
    for (const ref of feature.inputRefs) {
      if (names.has(ref.semanticPath?.role)) ref.semanticPath.name = names.get(ref.semanticPath.role);
    }
  }
  return mapped;
}

function partIds(part) {
  const owned = new Set([part.id]);
  for (const entries of [part.parameters, part.referenceGeometry, part.sketches, part.sketchBlockDefinitions,
    part.features, part.bodies, part.bodyPatterns]) {
    for (const entry of entries ?? []) owned.add(entry.id);
  }
  for (const sketch of part.sketches) {
    for (const instance of sketch.constrained?.blockInstances ?? []) owned.add(instance.id);
    for (const relation of sketch.constrained?.relations ?? []) owned.add(relation.id);
  }
  for (const feature of part.features) if (feature.operationId) owned.add(feature.operationId);
  return owned;
}

function bundleIds(bundle) {
  const ids = collectImportedAppearanceIds(bundle, partIds(bundle.part));
  for (const entry of bundle.materials) ids.add(entry.id);
  for (const entry of bundle.resources) ids.add(entry.id);
  return ids;
}

function fileMappings(bundle, previous) {
  const ids = new Map(previous?.ids);
  const targets = new Set(ids.values());
  for (const target of bundleIds(bundle)) {
    if (targets.has(target)) continue;
    const local = ids.has(target) ? scopedId('local-', previous.fileId, target) : target;
    if (ids.has(local)) fail('LINK_CONFLICT', '零件內的識別碼「' + local + '」已被其他項目使用。');
    ids.set(local, target);
  }
  return [...ids];
}

function partDocument(bundle, header, fileId, previous) {
  const { part, materials, resources, configurationSet } = bundle;
  if (!previous) {
    return {
      schemaVersion: 5, projectId: fileId, name: part.name, units: header.units,
      parameters: header.parameters, materials, partDefinitions: [part], assemblyDefinitions: [], resources,
      partConfigurationSets: configurationSet ? [configurationSet] : [], metadata: {},
      rootDocument: { kind: 'part', partId: part.id },
    };
  }
  const { source, ids, scope } = previous;
  const restored = remapBundle(bundle, new Map(ids.map(([local, target]) => [target, local])));
  const result = { ...source, partDefinitions: [restored.part], partConfigurationSets: restored.configurationSet ? [restored.configurationSet] : [] };
  if (scope === 'part') {
    const global = new Set(source.parameters.map(parameter => parameter.id));
    result.parameters = restored.part.parameters.filter(parameter => global.has(parameter.id));
    result.partDefinitions = [{ ...restored.part, parameters: restored.part.parameters.filter(parameter => !global.has(parameter.id)) }];
  } else {
    result.parameters = header.parameters;
  }
  for (const key of ['materials', 'resources']) {
    const entries = indexById(source[key]);
    for (const entry of restored[key]) entries.set(entry.id, entry);
    result[key] = [...entries.values()];
  }
  return result;
}

function bundleHash(bundle, parameters) {
  return studioSha256TextHex(JSON.stringify([bundle, parameters]));
}

function detachProjections(project, bundle) {
  const bound = new Set(bundle.part.sketches.filter(sketch => sketch.extensions?.externalProjection).map(sketch => sketch.id));
  if (!bound.size) return [];
  bundle.part = resolveStudioExternalSketchPart(project, bundle.part.id);
  const projections = [];
  for (const sketch of bundle.part.sketches) {
    if (!bound.has(sketch.id)) continue;
    const evidence = sketch.extensions.externalProjectionEvidence;
    const hash = studioSha256TextHex(JSON.stringify(sketch.constrained));
    projections.push({ sketchId: sketch.id, reference: evidence.reference, hash });
    delete sketch.extensions.externalProjectionEvidence;
  }
  return projections;
}

function restoreProjections(bundle, projections) {
  if (!projections?.length) return;
  const sketches = indexById(bundle.part.sketches);
  for (const { sketchId, reference, hash } of projections) {
    const sketch = sketches.get(sketchId);
    if (!sketch?.constrained || studioSha256TextHex(JSON.stringify(sketch.constrained)) !== hash) {
      fail('LINK_CONFLICT', '「' + bundle.part.name + '」的外部投影草圖已在零件檔中修改，無法直接套用原參照。');
    }
    sketch.constrained = { entities: [], constraints: [], blockInstances: [], relations: [] };
    sketch.extensions = { externalProjection: reference, ...sketch.extensions };
  }
}

function makeManifest(document, split, links) {
  return validateManifest({ format: ASSEMBLY, document: split.header, keys: Object.keys(document), order: split.order, links });
}

function previousLinks(project, previousManifest) {
  if (project.rootDocument.kind !== 'assembly') fail('BAD_ASSEMBLY', '請先建立組合件。');
  if (previousManifest?.document && previousManifest.document.projectId !== project.projectId) fail('LINK_CONFLICT', '零件連結屬於其他組合件。');
  if (previousManifest) validateLinks(previousManifest.links);
  return previousManifest?.links ?? [];
}

export function splitAssembly(document, previousManifest = null, namespace = null) {
  const project = prepareStudioV5Project(document);
  return encodeAssembly(project, previousLinks(project, previousManifest),namespace);
}

function encodeAssembly(project, previousLinks,namespace = null) {
  const split = partition(project);
  const old = new Map(previousLinks.map(link => [link.partId, link]));
  const reserved = new Map(previousLinks.map(link => [fileNameKey(link.fileName), 2]));
  const parts = [], links = [];
  let total = 0;
  for (const bundle of split.bundles) {
    const projections = detachProjections(project, bundle);
    const { id: partId, name } = bundle.part;
    const previous = old.get(partId);
    const ids = fileMappings(bundle, previous);
    const fileId = previous?.fileId ?? (namespace ? scopedId('file-',namespace,partId) : unique('file-'));
    const fileName = previous?.fileName ?? availableFileName(name, reserved);
    const scope = previous?.scope ?? 'project';
    const fingerprint = bundleHash(bundle, scope === 'project' ? project.parameters : []);
    const cache = storedParts.get(previous);
    let bytes, hash;
    if (cache && cache.fingerprint === fingerprint) {
      ({ bytes, hash } = cache);
    } else {
      if (!cache && scope === 'part') fail('LINK_CONFLICT', '請先重新載入來源零件，再儲存組合件。');
      const prior = cache ? { source: readPart(cache.bytes).document, scope, ids } : null;
      const source = partDocument(bundle, project, fileId, prior);
      try {
        bytes = writePart(source, fileId).bytes;
      } catch (error) {
        fail('LINK_CONFLICT', '「' + name + '」無法獨立儲存，請先解除跨零件參照。' + error.message);
      }
      hash = studioSha256BytesHex(bytes);
    }
    total += bytes.byteLength;
    checkBytes(total, MAX_TOTAL_BYTES);
    const link = { fileId, partId, sourcePartId: previous?.sourcePartId ?? partId, scope, ids, fileName, name, hash };
    if (projections.length) link.projections = projections;
    storedParts.set(link, { fingerprint, bytes, hash });
    links.push(link);
    parts.push({ fileId, partId, fileName, bytes: new Uint8Array(bytes), hash });
  }
  const manifest = makeManifest(project, split, links);
  const bytes = encode(manifest);
  checkBytes(total + bytes.byteLength, MAX_TOTAL_BYTES);
  return { manifest, bytes, parts };
}

function localBundle(source) {
  const [bundle] = partition(source).bundles;
  if (source.parameters.length) {
    const names = new Set(bundle.part.parameters.map(parameter => parameter.name));
    if (source.parameters.some(parameter => names.has(parameter.name))) {
      fail('LINK_CONFLICT', '請先將零件與專案中同名的參數改為不同名稱。');
    }
    bundle.part = { ...bundle.part, parameters: [...source.parameters, ...bundle.part.parameters] };
  }
  return bundle;
}

function projectWithParts(manifest, bundles) {
  const project = {
    ...manifest.document,
    partDefinitions: bundles.map(bundle => bundle.part),
    partConfigurationSets: bundles.map(bundle => bundle.configurationSet).filter(Boolean),
  };
  for (const key of ['materials', 'resources']) {
    const entries = indexById(project[key]);
    for (const bundle of bundles) {
      for (const entry of bundle[key]) {
        if (entries.has(entry.id) && JSON.stringify(entries.get(entry.id)) !== JSON.stringify(entry)) {
          fail('LINK_CONFLICT', '共用材料或資源「' + entry.id + '」有不同版本，請先統一內容或改用獨立識別碼。');
        }
        entries.set(entry.id, entry);
      }
    }
    const order = new Set([...manifest.order[key], ...entries.keys()]);
    project[key] = [...order].filter(key => entries.has(key)).map(key => entries.get(key));
  }
  validateAssemblyAppearances(project);
  const keys = new Set([...manifest.keys, ...Object.keys(project)]);
  return prepareStudioV5Project(Object.fromEntries([...keys].filter(key => Object.hasOwn(project, key)).map(key => [key, project[key]])));
}

export function resolveAssembly(manifest, files) {
  validateManifest(manifest);
  const changedPartIds = [], links = [], bundles = [];
  const used = collectImportedOwnedIds(manifest.document);
  for (const link of manifest.links) for (const [, target] of link.ids) used.add(target);
  let total = encode(manifest).byteLength;
  for (const link of manifest.links) {
    const bytes = files.get(link.fileId);
    if (!bytes) fail('MISSING_PART', '找不到零件檔「' + link.fileName + '」。');
    total += bytes.byteLength;
    checkBytes(total, MAX_TOTAL_BYTES);
    const { document: source, fileId } = readPart(bytes);
    if (fileId !== link.fileId || source.rootDocument.partId !== link.sourcePartId) {
      fail('WRONG_PART', '「' + link.fileName + '」的檔案或零件識別碼與組合件不符。');
    }
    const ids = new Map(link.ids);
    let scope = link.scope;
    if (scope === 'project' && JSON.stringify(source.parameters) !== JSON.stringify(manifest.document.parameters)) {
      scope = 'part';
      for (const parameter of source.parameters) {
        ids.set(parameter.id, scopedId('parameter-', fileId, parameter.id));
      }
    }
    const raw = scope === 'part' ? localBundle(source) : partition(source).bundles[0];
    const hash = studioSha256BytesHex(bytes);
    if (hash !== link.hash) {
      changedPartIds.push(link.partId);
      for (const local of partIds(raw.part)) {
        if (ids.has(local) || local === link.sourcePartId) continue;
        const target = used.has(local) ? scopedId('id-', fileId, local) : local;
        ids.set(local, target);
        used.add(target);
      }
    }
    const bundle = remapBundle(raw, ids);
    const accepted = { ...link, scope, ids: [...ids], hash, name: bundle.part.name };
    const fingerprint = bundleHash(bundle, scope === 'project' ? source.parameters : []);
    restoreProjections(bundle, link.projections);
    storedParts.set(accepted, { fingerprint, bytes: new Uint8Array(bytes), hash });
    links.push(accepted);
    bundles.push(bundle);
  }
  const document = projectWithParts(manifest, bundles);
  return { document, changedPartIds, manifest: { ...manifest, links } };
}

export function linkedTabBundle(document,source,existing) {
  const raw = localBundle(source);
  const used = collectImportedAppearanceIds(document,collectImportedOwnedIds(document));
  const ids = new Map(existing || []);
  for (const key of bundleIds(raw)) {
    if (!ids.has(key)) ids.set(key, used.has(key) ? unique('id-') : key);
  }
  return {bundle:remapBundle(raw,ids),ids:[...ids]};
}

export function linkedBundle(used, source, fileId, fileName, bytes) {
  const raw = localBundle(source);
  const ids = new Map();
  for (const key of bundleIds(raw)) ids.set(key, used.has(key) ? unique('id-') : key);
  const bundle = remapBundle(raw, ids);
  collectImportedAppearanceIds(bundle, collectImportedOwnedIds(bundle, used));
  const hash = studioSha256BytesHex(bytes);
  const link = {
    fileId, partId: bundle.part.id, sourcePartId: raw.part.id, scope: 'part',
    ids: [...ids], fileName, name: bundle.part.name, hash,
  };
  storedParts.set(link, { fingerprint: bundleHash(bundle, []), bytes: new Uint8Array(bytes), hash });
  return { bundle, link };
}

export function placementMatrix(position, angles = [0,0,0]) {
  if (![position, angles].every(values => Array.isArray(values) && values.length === 3 && values.every(Number.isFinite))) {
    fail('BAD_ASSEMBLY','請填入位置及旋轉角度。');
  }
  let transform = studioV5IdentityMatrix();
  for (const [i, angle] of angles.entries()) {
    if (!angle) continue;
    const axis = [0,0,0];
    axis[i] = 1;
    transform = studioV5MultiplyMatrices(studioV5RotationMatrix(axis, angle),transform);
  }
  transform.splice(12,3,...position);
  return transform;
}

function firstOccurrence(source, fileId, fileName, bytes, position, angles) {
  const { bundle, link } = linkedBundle(new Set(), source, fileId, fileName, bytes);
  const base = partDocument(bundle, { units: source.units, parameters: [] }, unique('project-'));
  const project = createStudioV5AssemblyFromPart(base, {
    id: unique('assembly-'), occurrenceId: unique('occurrence-'), name: bundle.part.name.slice(0, 196) + ' 組合件',
  });
  if (position) project.assemblyDefinitions[0].occurrences[0].baseTransform = placementMatrix(position,angles);
  return { document: project, manifest: makeManifest(project, partition(project), [link]) };
}

export function createAssembly(document, partFileId, partFileName) {
  const { source, fileId, bytes } = encodePart(document, partFileId);
  const fileName = partFileName || availableFileName(source.partDefinitions[0].name);
  return firstOccurrence(source, fileId, fileName, bytes);
}

export function attachParts(document, previousManifest, files, position = [0, 0, 0], pitch = 100, angles) {
  if (!(files instanceof Map) || !files.size) fail('INVALID_FILE', '請選擇至少一個零件檔。');
  if (!Array.isArray(position) || position.length !== 3 || ![...position, pitch].every(Number.isFinite)
      || !Number.isFinite(position[0] + pitch * (files.size - 1))) {
    fail('BAD_ASSEMBLY', '請提供有效的 X、Y、Z 座標與間距。');
  }
  let total = 0;
  for (const bytes of files.values()) total += checkedSize(bytes);
  checkBytes(total, MAX_TOTAL_BYTES);
  const pending = files.entries();
  const partIds = [];
  if (document.rootDocument.kind === 'part') {
    const root = document.partDefinitions[0];
    if (document.partDefinitions.length === 1 && !document.assemblyDefinitions.length
        && !root.features.length && !root.sketches.length && !root.referenceGeometry.length && !root.parameters.length
        && !document.parameters.length && !document.resources.length && !document.materials.length) {
      const [fileName, bytes] = pending.next().value;
      const { fileId, document: source } = readPart(bytes);
      ({ document, manifest: previousManifest } = firstOccurrence(source, fileId, fileName, bytes, position,angles));
      partIds.push(previousManifest.links[0].partId);
    } else {
      ({ document, manifest: previousManifest } = createAssembly(document));
    }
  }
  const count = document.assemblyDefinitions.reduce((n, assembly) => n + assembly.occurrences.length, 0);
  if (count + files.size - partIds.length > limits.occurrences) fail('LIMIT_OCCURRENCES', '元件實例數量超過上限。');
  const links = previousManifest ? previousLinks(document, previousManifest) : splitAssembly(document).manifest.links;
  const byFile = new Map(links.map(link => [link.fileId, link]));
  const names = new Map(links.map(link => [fileNameKey(link.fileName), link.fileId]));
  const parts = indexById(document.partDefinitions);
  const used = collectImportedAppearanceIds(document, collectImportedOwnedIds(document));
  const additions = [], placements = [];
  for (const [fileName, bytes] of pending) {
    const key = fileNameKey(fileName);
    const { fileId, document: source } = readPart(bytes);
    if (names.has(key) && names.get(key) !== fileId) fail('DUPLICATE_LINK', '已連結同名的另一個零件，請先替其中一個檔案更名。');
    names.set(key, fileId);
    let link = byFile.get(fileId);
    if (link) {
      if (link.sourcePartId !== source.rootDocument.partId || !parts.has(link.partId) || link.hash !== studioSha256BytesHex(bytes)) {
        fail('LINK_CONFLICT', '這份零件已變更，請先更新組合件中的連結。');
      }
    } else {
      if (parts.size >= limits.partDefinitions) fail('LIMIT_PARTS', '零件數量超過上限。');
      const imported = linkedBundle(used, source, fileId, fileName, bytes);
      link = imported.link;
      additions.push(imported.bundle);
      parts.set(link.partId, imported.bundle.part);
      byFile.set(fileId, link);
    }
    const baseTransform = placementMatrix([position[0] + pitch * partIds.length, position[1], position[2]],angles);
    const partId = link.partId;
    const id = unique('occurrence-');
    if (used.has(id) || document.projectId === id) fail('LINK_CONFLICT', '元件實例識別碼重複。');
    used.add(id);
    placements.push({
      id, name: parts.get(partId).name.trim(), definition: { kind: 'part', partId }, baseTransform,
      fixed: count === 0 && placements.length === 0 && partIds.length === 0, suppressed: false, visible: true,
    });
    partIds.push(partId);
  }
  const root = studioV5RootAssembly(document);
  const project = prepareStudioV5Project({
    ...document,
    partDefinitions: [...document.partDefinitions, ...additions.map(bundle => bundle.part)],
    materials: [...document.materials, ...additions.flatMap(bundle => bundle.materials)],
    resources: [...document.resources, ...additions.flatMap(bundle => bundle.resources)],
    partConfigurationSets: [...(document.partConfigurationSets ?? []), ...additions.map(bundle => bundle.configurationSet).filter(Boolean)],
    assemblyDefinitions: document.assemblyDefinitions.map(entry => entry === root ? { ...root, occurrences: [...root.occurrences, ...placements] } : entry),
  });
  const byPart = new Map([...byFile.values()].map(entry => [entry.partId, entry]));
  const ordered = project.partDefinitions.map(part => byPart.get(part.id));
  const manifest = ordered.every(Boolean)
    ? makeManifest(project, partition(project), ordered)
    : encodeAssembly(project, [...byFile.values()]).manifest;
  const size = manifest.links.reduce((n, link) => n + (storedParts.get(link)?.bytes.byteLength ?? 0), encode(manifest).byteLength);
  checkBytes(size, MAX_TOTAL_BYTES);
  return { document: project, manifest, partIds };
}

export function attachPart(document, previousManifest, bytes, fileName, position) {
  const { partIds, ...result } = attachParts(document, previousManifest, new Map([[fileName, bytes]]), position);
  return { ...result, partId: partIds[0] };
}

export function replaceLinkedPart(document, manifest, partId, data) {
  const current = splitAssembly(document,manifest);
  const previous = current.manifest.links.find(link => link.partId === partId);
  if (!previous || previous.projections?.length) fail('LINK_CONFLICT','請先確認零件與外部參照。');
  const {fileId,document:source} = readPart(data);
  if (current.manifest.links.some(link => link.partId !== partId && link.fileId === fileId)) fail('DUPLICATE_LINK','這份零件已經連結，請在組合件使用取代。');
  const used = collectImportedOwnedIds(current.manifest.document);
  for (const link of current.manifest.links) if (link !== previous) for (const [,key] of link.ids) used.add(key);
  const {link} = linkedBundle(used,source,fileId,previous.fileName,data);
  link.partId = partId;
  link.ids = link.ids.map(([key,value]) => [key,key === link.sourcePartId ? partId : value]);
  const input = new Map(current.parts.map(file=>[file.fileId,file.bytes]));
  input.set(fileId,data);
  current.manifest.links = current.manifest.links.map(item => item === previous ? link : item);
  return resolveAssembly(current.manifest,input);
}
