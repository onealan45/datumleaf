import { prepareStudioV5Project, STUDIO_V5_PROJECT_LIMITS as limits } from './studio-project-v5.js';
import { collectImportedOwnedIds, remapImportedIds, studioV5RootAssembly, switchStudioV5PartConfiguration,
  createStudioV5ComponentOccurrence, replaceStudioV5ComponentOccurrence } from './studio-v5-runtime-document.js';
import { inspectStudioDrawingBook } from './studio-drawing-book.js';
import { partFileId, placementMatrix, readPart, writePart, splitAssembly, readAssembly, resolveAssembly, linkedBundle } from './studio-linked-documents.js';
import { studioSha256BytesHex as digest } from './studio-sha256.js';
import { safePath } from './studio-linked-storage.js';

const ASSEMBLY = 'datumleaf.assembly/v2';
const DRAWING = 'datumleaf.drawing/v1';
const resolvedVersions = new WeakMap();
const fresh = () => 'file-' + crypto.randomUUID();
const text = new TextDecoder('utf-8', { fatal: true });
const bytes = value => new TextEncoder().encode(JSON.stringify(value));
const validId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9.:_-]{0,199}$/i.test(id);
const normalized = path => safePath(path).normalize('NFC').toUpperCase();
const mapBy = (list, key) => new Map(list.map(item => [item[key], item]));
const error = (message, code = 'BAD_PROJECT', details = {}) => {
  throw Object.assign(new Error(message), { code, ...details });
};
const modelId = document => document.rootDocument.assemblyId ?? document.rootDocument.partId;
const drawingKey = key => ['drawingBook','drawingViews','drawingStandards','drawingAnnotations','drawingTables','drawingPose','drawingOverview'].includes(key);
const projectData = (document, drawing) => Object.fromEntries(Object.entries(document.extensions ?? {}).filter(([key]) => drawingKey(key) === drawing));

function checkLink(ref, suffix) {
  if (!validId(ref?.fileId) || !validId(ref?.definitionId) || !normalized(ref.fileName).endsWith(suffix)
      || !/^[0-9a-f]{64}$/.test(ref.hash)) error('文件參照無效，請核對檔名、識別碼和版本。');
}

export function readEnvelope(name, data) {
  const path = normalized(name);
  if (!(data instanceof Uint8Array) || !data.length || data.length > limits.fileBytes) error('無效或過大的設計檔。');
  if (path.endsWith('.DPART')) return { fileId: partFileId(data), kind: 'part' };
  const record = JSON.parse(text.decode(data));
  if (path.endsWith('.DDRW')) {
    if (record?.format !== DRAWING || !validId(record.fileId) || !record.drawing?.drawingBook
      || Object.keys(record.drawing).some(key => !drawingKey(key)) || !Array.isArray(record.configurations)
      || !['assembly', 'part'].includes(record.source?.kind)) error('工程圖格式或模型設定無效。');
    checkLink(record.source, record.source.kind === 'part' ? '.DPART' : '.DASM');
    if (record.versions && (!Array.isArray(record.versions) || record.versions.length > 10001 ||
        record.versions.some(pair => !Array.isArray(pair) || pair.length !== 2 || !safePath(pair[0]) || !/^[0-9a-f]{64}$/.test(pair[1]))
        || new Map(record.versions).size !== record.versions.length)) error('工程圖所用版本的清單無效。');
    return { ...record, kind: 'drawing' };
  }
  if (record?.format !== ASSEMBLY) {
    const manifest = readAssembly(data);
    return { ...manifest, kind: 'assembly', fileId: manifest.document.projectId, children: [] };
  }
  const project = record.document;
  if (!validId(record.fileId) || project?.projectId !== record.fileId || project.rootDocument?.kind !== 'assembly'
    || !Array.isArray(project.assemblyDefinitions) || project.assemblyDefinitions.length !== 1
    || project.assemblyDefinitions[0]?.id !== project.rootDocument.assemblyId
    || !Array.isArray(record.children) || record.children.length > limits.assemblyDefinitions
    || !Array.isArray(record.links) || record.links.length > limits.partDefinitions
    || !Array.isArray(record.keys) || !record.order) error('子組合件的文件、識別碼或數量無效。');
  for (const ref of record.children) checkLink(ref, '.DASM');
  for (const link of record.links) checkLink({ ...link, definitionId: link.sourcePartId }, '.DPART');
  const targets = new Set(record.children.map(entry => entry.definitionId));
  const parts = new Set(record.links.map(entry => entry.partId));
  if (targets.size !== record.children.length || parts.size !== record.links.length) error('組合件參照重複。');
  for (const occurrence of project.assemblyDefinitions[0].occurrences) {
    const ref = occurrence?.definition;
    if (!(ref?.kind === 'part' ? parts.has(ref.partId) : ref?.kind === 'assembly' && targets.has(ref.assemblyId))) {
      error('組合件缺少實例使用的來源。');
    }
  }
  return { ...record, kind: 'assembly' };
}

export function writeDrawing(document, source, fileId = fresh(), accepted = resolvedVersions.get(document)) {
  const drawing = projectData(document, true);
  if (!drawing.drawingBook) error('請先在工程圖工作區建立圖紙集。');
  inspectStudioDrawingBook(document);
  const ref = { ...source, kind: document.rootDocument.kind, definitionId: modelId(document) };
  checkLink(ref, ref.kind === 'part' ? '.DPART' : '.DASM');
  const configurations = document.partConfigurationSets.filter(set => set.activeConfigurationId)
    .map(({ partId, activeConfigurationId }) => ({ partId, activeConfigurationId }));
  const versions = accepted ? [...accepted].filter(([path]) => !path.toLowerCase().endsWith('.ddrw') && path !== ref.fileName)
    .sort(([left],[right]) => left < right ? -1 : left === right ? 0 : 1) : [];
  const workspace = document.extensions?.datumleafFile?.type === 'drawing'
    ? {name:document.name,settings:document.extensions.datumleafFile,pdm:document.extensions.pdm} : null;
  return bytes({ format: DRAWING, fileId, source: ref, configurations, drawing, versions, ...(workspace?{workspace}:{}) });
}

export function applyDrawing(document, drawing) {
  if (drawing.source.definitionId !== modelId(document) || drawing.source.kind !== document.rootDocument.kind) {
    error('來源模型的定義與工程圖不同。', 'WRONG_MODEL');
  }
  let candidate = document;
  for (const { partId, activeConfigurationId } of drawing.configurations) {
    const set = candidate.partConfigurationSets.find(entry => entry.partId === partId);
    if (!set) error('找不到工程圖指定的組態，請先修復來源。');
    if (set.activeConfigurationId !== activeConfigurationId) candidate = switchStudioV5PartConfiguration(candidate, partId, activeConfigurationId);
  }
  candidate = prepareStudioV5Project({ ...candidate, extensions: { ...projectData(candidate, false), ...drawing.drawing } });
  if (drawing.workspace) {
    const {name,settings,pdm}=drawing.workspace;
    if(settings?.type!=='drawing' || !Array.isArray(settings.links))error('工程圖文件設定不完整。');
    candidate=prepareStudioV5Project({...candidate,name,projectId:drawing.fileId,extensions:{
      ...candidate.extensions,datumleafFile:settings,...(pdm?{pdm}:{})
    }});
  }
  inspectStudioDrawingBook(candidate);
  return candidate;
}

export function restoreModel(document, original) {
  const result = { ...document, extensions: { ...projectData(document, false), ...projectData(original, true) } };
  if(original.projectId && document.extensions?.datumleafFile?.type==='drawing') {
    result.projectId=original.projectId;
    result.name=original.name;
    for(const key of ['datumleafFile','pdm']){
      if(original.extensions?.[key])result.extensions[key]=original.extensions[key];
      else delete result.extensions[key];
    }
  }
  if (!original.extensions && !Object.keys(result.extensions).length) delete result.extensions;
  return result;
}

function ordered(values, order = []) {
  const lookup = mapBy(values, 'id');
  return [...new Set([...order, ...lookup.keys()])].filter(id => lookup.has(id)).map(id => lookup.get(id));
}

function subName(name, reserved) {
  const stem = name.replace(/[<>:"/\\|?*\p{Cc}\p{Cs}\p{Bidi_Control}\u2028\u2029]/gu, '_').slice(0, 100);
  let path = '模組/組合-' + stem + '.dasm';
  let i = 1;
  while (reserved.has(normalized(path))) path = '模組/組合-' + stem + '-' + (++i) + '.dasm';
  return path;
}

export function splitTree(split, rootName, previous = new Map(), paths = new Map(), independent = false) {
  const { manifest, parts } = split;
  const header = manifest.document;
  const assemblies = mapBy(header.assemblyDefinitions, 'id');
  const rootId = header.rootDocument.assemblyId;
  const names = new Set(), files = new Map(), modules = new Map(), links = new Map();
  function reserve(path, suffix) {
    const key = normalized(path);
    if (!key.endsWith(suffix) || names.has(key)) error('路徑重複或副檔名不符。' + path, 'DUPLICATE_NAME');
    names.add(key);
    return path;
  }
  const partById = mapBy(parts, 'partId');
  const used = new Set();
  for (const assembly of assemblies.values()) {
    for (const { definition } of assembly.occurrences) used.add(definition.partId ?? definition.assemblyId);
  }
  for (const link of manifest.links) {
    const part = partById.get(link.partId);
    const fileName = reserve(paths.get(link.partId) || link.fileName, '.DPART');
    const output = independent ? writePart(readPart(part.bytes).document) : part;
    files.set(fileName, output.bytes);
    links.set(link.partId, { ...link, fileName, fileId: output.fileId, hash: output.hash ?? digest(output.bytes) });
  }
  for (const [id, entry] of assemblies) {
    const old = previous.get(id);
    const path = id === rootId ? rootName : paths.get(id) || old?.fileName || subName(entry.name, names);
    const fileId = independent ? fresh() : old?.fileId || (id === rootId ? header.projectId : fresh());
    modules.set(id, { fileId, fileName: reserve(path, '.DASM'), definitionId: id });
  }
  const visiting = new Set();
  function store(id) {
    const node = modules.get(id);
    if (!node || visiting.has(id)) error('組合件循環參照或來源遺失。', 'CYCLIC_ASSEMBLY');
    if (node.hash) return node;
    visiting.add(id);
    const entry = assemblies.get(id);
    const childIds = new Set(), partIds = new Set();
    for (const { definition: ref } of entry.occurrences) {
      if (ref.kind === 'assembly') childIds.add(ref.assemblyId);
      else partIds.add(ref.partId);
    }
    if (id === rootId) {
      for (const key of assemblies.keys()) if (key !== id && !used.has(key)) childIds.add(key);
      for (const key of links.keys()) if (!used.has(key)) partIds.add(key);
    }
    const children = [...childIds].map(key => {
      const { fileId, fileName, definitionId, hash } = store(key);
      return { fileId, fileName, definitionId, hash };
    });
    const old = previous.get(id);
    const document = { ...(id !== rootId && old?.header || header), projectId: node.fileId,
      assemblyDefinitions: [entry], rootDocument: { kind: 'assembly', assemblyId: id } };
    if (id !== rootId) {
      document.name = old?.header?.name || entry.name;
      document.metadata = old?.metadata || {};
      document.extensions = old?.extensions || {};
    }
    node.header = document;
    node.metadata = document.metadata;
    node.extensions = document.extensions;
    const order = id === rootId ? { ...manifest.order, assemblies: [...assemblies.keys()], parts: [...links.keys()] } : manifest.order;
    const record = { format: ASSEMBLY, fileId: node.fileId, document, order, keys: Object.keys(document).concat('partDefinitions', 'partConfigurationSets'),
      children, links: [...partIds].map(key => links.get(key)) };
    if (id === rootId) record.keys = manifest.keys;
    const data = bytes(record);
    if (data.length > limits.fileBytes) error('組合件檔超過大小上限。');
    node.hash = digest(data);
    files.set(node.fileName, data);
    visiting.delete(id);
    return node;
  }
  store(rootId);
  return { files, modules, rootName, links: [...links.values()] };
}

function mapAssemblyReferences(assembly, ids) {
  const mapped = remapImportedIds(assembly, ids);
  for (const mate of mapped.mates) {
    for (const reference of mate.references || []) {
      const path = reference.semanticPath;
      if (reference.ownerKind !== 'body' || !path?.name?.startsWith('F')) continue;
      const prefix = [...ids.keys()].filter(id => path.name.startsWith('F' + id + ':')).sort((a, b) => b.length - a.length)[0];
      if (prefix) path.name = 'F' + ids.get(prefix) + path.name.slice(prefix.length + 1);
    }
  }
  return mapped;
}

export function openTree(files, rootName) {
  const index = new Map(), parsed = new Map(), expected = new Map(), renamed = [], changed = new Set();
  const modules = new Map(), partFiles = new Map(), links = new Map(), assemblies = new Map(), chain = [];
  let total = 0;
  for (const [name, data] of files) {
    total += data.byteLength;
    if (total > 256 * 1024 * 1024 || files.size > 10001) error('專案總容量或檔案數超過上限。');
    const key = normalized(name);
    if (index.has(key)) error('專案有重複的路徑。', 'DUPLICATE_NAME');
    index.set(key, name);
  }
  function get(name) {
    if (!parsed.has(name)) parsed.set(name, readEnvelope(name, files.get(name)));
    return parsed.get(name);
  }
  let identities;
  function find(ref) {
    const path = index.get(normalized(ref.fileName));
    let match = path && get(path).fileId === ref.fileId ? path : null;
    if (path && !match) error('同名檔案的識別碼不同。' + ref.fileName, 'MISSING_FILE', {ref});
    if (!match) {
      if (!identities) {
        identities = new Map();
        for (const name of files.keys()) {
          let id;
          try { id = get(name).fileId; } catch { continue; }
          identities.set(id, identities.has(id) ? null : name);
        }
      }
      match = identities.get(ref.fileId);
      if (match === null) error('相同識別碼有多個副本，請只選一份。', 'DUPLICATE_LINK');
      if (!match) error('缺少參照檔。' + ref.fileName, 'MISSING_FILE', { ref });
    }
    if (match !== ref.fileName) renamed.push([ref.fileName, match]);
    const hash = track(match);
    if (ref.hash !== hash) changed.add(match);
    return match;
  }
  function track(name) {
    if (!expected.has(name)) expected.set(name, digest(files.get(name)));
    return expected.get(name);
  }
  const occupied = new Set();
  const linkedFiles = new Map();
  function visit(name) {
    const record = get(name);
    if (record.kind !== 'assembly') error('子組合件必須是 .dasm。');
    const entry = record.document;
    const id = modelId(entry);
    if (chain.includes(name)) error('循環參照 · ' + [...chain, name].join(' → '), 'CYCLIC_ASSEMBLY');
    if (chain.length >= limits.assemblyDepth) error('子組合件超過深度上限。');
    if (modules.has(id)) {
      const before = modules.get(id);
      if (before.fileName !== name || before.fileId !== record.fileId) error('兩個不同組合件使用同一定義。', 'DUPLICATE_LINK');
      return;
    }
    if (modules.size >= limits.assemblyDefinitions) error('組合件數量超過限制。');
    const hash = track(name);
    modules.set(id, { fileId: record.fileId, fileName: name, definitionId: id, hash, metadata: entry.metadata, extensions: entry.extensions, header:entry });
    chain.push(name);
    const replacements = new Map();
    for (const link of record.links) {
      const path = find(link);
      const prior = linkedFiles.get(link.fileId);
      if (prior && (prior.fileName !== path || prior.sourcePartId !== link.sourcePartId)) {
        error('共用零件來源或識別碼對照不一致。', 'LINK_CONFLICT');
      }
      const targets = new Map(prior?.ids);
      const ids = link.ids.map(([local, original]) => {
        let target = targets.get(local);
        if (!target) {
          if (prior) error('共用零件的識別碼對照不完整。', 'LINK_CONFLICT');
          target = links.has(link.partId) && occupied.has(original)
            ? 'id-' + digest(new TextEncoder().encode(JSON.stringify([link.fileId, local]))).slice(0, 40)
            : original;
          if (links.has(link.partId) && occupied.has(target)) error('零件識別碼衝突。', 'LINK_CONFLICT');
          occupied.add(target);
        }
        replacements.set(original, target);
        return [local, target];
      });
      if (!prior) {
        const partId = replacements.get(link.partId) || link.partId;
        const mapped = { ...link, partId, ids, fileName: path };
        links.set(partId, mapped);
        linkedFiles.set(link.fileId, mapped);
      }
      partFiles.set(link.fileId, files.get(path));
    }
    for (const child of record.children) {
      const path = find(child);
      if (get(path).document?.rootDocument?.assemblyId !== child.definitionId) error('子組合件的定義已被替換。', 'WRONG_MODEL');
      visit(path);
    }
    for (const assembly of entry.assemblyDefinitions) {
      if (assemblies.has(assembly.id)) error('組合件定義衝突。', 'DUPLICATE_LINK');
      assemblies.set(assembly.id, [...replacements].some(([from, to]) => from !== to) ? mapAssemblyReferences(assembly, replacements) : assembly);
    }
    chain.pop();
  }
  const main = get(rootName);
  track(rootName);
  const drawing = main.kind === 'drawing' ? main : null;
  const modelName = drawing ? find(drawing.source) : rootName;
  const model = get(modelName);
  let result;
  if (model.kind === 'part') result = readPart(files.get(modelName));
  else {
    visit(modelName);
    const orderedLinks = ordered([...links.values()].map(link => ({ id: link.partId, link })), model.order.parts).map(entry => entry.link);
    const manifest = { format: 'datumleaf.assembly/v1', document: { ...model.document,
      assemblyDefinitions: ordered([...assemblies.values()], model.order.assemblies) }, keys: model.keys, order: model.order, links: orderedLinks };
    result = resolveAssembly(manifest, partFiles);
  }
  const original = result.document;
  const document = drawing ? applyDrawing(original, drawing) : original;
  if (drawing) {
    const accepted = new Map(drawing.versions);
    for (const [name, version] of expected) {
      if (name === modelName || name === rootName || !accepted.has(name)) continue;
      if (accepted.get(name) === version) changed.delete(name);
      else changed.add(name);
    }
  }
  resolvedVersions.set(document, expected);
  return { ...result, kind: model.kind, fileId: model.fileId, fileName: modelName, modules, expected, drawing, original,
    document, changed: [...changed], renamed, rootName };
}

export function assembleModule(project, previous, source, position, replaceId = null, angles) {
  if (source.kind !== 'assembly' || source.drawing || project.rootDocument.kind !== 'assembly') error('請指定組合件檔案。');
  const assemblyId = source.document.rootDocument.assemblyId;
  if (source.document.assemblyDefinitions.some(entry => entry.id === project.rootDocument.assemblyId)) error('不能把整機插入自己的子組合件。', 'CYCLIC_ASSEMBLY');
  const current = splitAssembly(project, previous);
  const links = mapBy(current.manifest.links, 'fileId');
  const target = prepareStudioV5Project(project);
  const used = collectImportedOwnedIds(target);
  const ids = new Map();
  const files = splitAssembly(source.document, source.manifest);
  const existing = mapBy(target.assemblyDefinitions, 'id');
  for (const part of files.parts) {
    const entry = links.get(part.fileId);
    const before = source.manifest.links.find(link => link.fileId === part.fileId);
    if (entry) {
      if (entry.hash !== part.hash || entry.sourcePartId !== before.sourcePartId) error('來源零件版本不一致，請先更新連結。', 'LINK_CONFLICT');
      const local = new Map(entry.ids);
      for (const [key, prior] of before.ids) ids.set(prior, local.get(key) || key);
      ids.set(before.partId, entry.partId);
      continue;
    }
    const { link, bundle } = linkedBundle(used, readPart(part.bytes).document, part.fileId, part.fileName, part.bytes);
    if ([...links.values()].some(other => normalized(other.fileName) === normalized(link.fileName))) {
      link.fileName = '共用/' + part.fileId.slice(0, 60).replaceAll(':','-') + '-' + part.fileName.split('/').pop();
    }
    links.set(link.fileId, link);
    const local = new Map(link.ids);
    for (const [key, prior] of before.ids) ids.set(prior, local.get(key) || key);
    target.partDefinitions.push(bundle.part);
    if (bundle.configurationSet) target.partConfigurationSets.push(bundle.configurationSet);
    target.resources.push(...bundle.resources);
    target.materials.push(...bundle.materials);
  }
  for (const assembly of source.document.assemblyDefinitions) {
    const entry = mapAssemblyReferences(assembly, ids);
    const prior = existing.get(entry.id);
    if (prior && JSON.stringify(prior) !== JSON.stringify(entry)) error('模組已變更，請先更新連結。', 'LINK_CONFLICT');
    if (!prior) target.assemblyDefinitions.push(entry);
  }
  const definition = { kind: 'assembly', assemblyId };
  const document = replaceId ? replaceStudioV5ComponentOccurrence(target, replaceId, definition)
    : createStudioV5ComponentOccurrence(target, { id: fresh(), name: studioV5RootAssembly(source.document).name, definition, baseTransform: placementMatrix(position,angles) });
  const manifest = splitAssembly(document, { ...current.manifest, links: [...links.values()] }).manifest;
  return { document, manifest };
}

export function parentAssembly(source, name, position = [0, 0, 0], angles) {
  const original = source.document;
  const child = studioV5RootAssembly(original);
  const id = fresh();
  const baseTransform = placementMatrix(position,angles);
  const parent = {
    id, name, parameters: [], mates: [], occurrencePatterns: [], explodedViews: [], sectionViews: [],
    occurrences: [{ id: fresh(), name: child.name, definition: { kind: 'assembly', assemblyId: child.id },
      baseTransform, fixed: true, suppressed: false, visible: true }],
  };
  const document = prepareStudioV5Project({ ...original, projectId: fresh(), name, metadata: {}, extensions: {},
    rootDocument: { kind: 'assembly', assemblyId: id }, assemblyDefinitions: [...original.assemblyDefinitions, parent] });
  const manifest = splitAssembly(document, { links: source.manifest.links }).manifest;
  return { document, manifest };
}
