import {summary as materialSummary} from './studio-materials.js';
import { prepareStudioV5Project } from './studio-project-v5.js';
import { solveStudioV5Assembly } from './studio-v5-assembly.js';
import { studioPartConfigurationSettings } from './studio-part-configurations.js';

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}
const keyOf = (value) => JSON.stringify(canonical(value));
const compare = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true, sensitivity: 'base' }) || String(a).localeCompare(String(b), 'en');

export function studioBomIdentity(definition, parameterOverrides = {}, kind = 'part', project = null) {
  const explicitOccurrenceConfiguration = Object.keys(parameterOverrides).length > 0;
  if (kind === 'part' && project?.partConfigurationSets?.some((entry) => entry.partId === definition.id)) {
    parameterOverrides = studioPartConfigurationSettings(project, definition, parameterOverrides).parameterOverrides;
  }
  const metadata = definition.metadata || {};
  const extensions = definition.extensions || {};
  let partNumber = String(metadata.partNumber || extensions.partNumber || definition.id).trim();
  const configurationKey = keyOf(parameterOverrides);
  const catalog = extensions.standardPartCatalog;
  if (catalog?.configurationData && configurationKey !== '{}') {
    const match = Object.values(catalog.configurationData).find((entry) => entry && keyOf(entry.dimensions || {}) === configurationKey);
    if (!match) throw new Error('Standard-part occurrence overrides for family "' + catalog.familyId + '" match no catalog configuration; the BOM cannot assign an orderable part number.');
    if (explicitOccurrenceConfiguration || Object.values(catalog.configurationData).some((entry) => entry?.partNumber === partNumber)) partNumber = String(match.partNumber);
  }
  const revision = String(metadata.revision || extensions.revision || '');
  return {
    key: keyOf({ partNumber, revision, configurationKey, partId: definition.id }),
    definitionKind: kind,
    definitionId: definition.id,
    partId: definition.id,
    name: definition.name,
    partNumber,
    revision,
    configurationKey,
    configuration: canonical(parameterOverrides),
    description: String(metadata.description || definition.name || definition.id),
    material: kind==='part' && project && (definition.extensions?.datumleafMaterial || definition.bodies?.some(b=>b.materialId))
      ? materialSummary(project,definition) : metadata.material || extensions.material || '',
    manufacturerModel: String(metadata.manufacturerModel || ''),
    classification: String(metadata.classification || ''),
    properties: canonical(metadata.properties || {}),
  };
}

function groupParts(instances) {
  const groups = new Map();
  for (const instance of [...instances].sort((a, b) => compare(a.id, b.id))) {
    const key = instance.identity.key;
    if (!groups.has(key)) groups.set(key, { ...instance.identity, quantity: 0, instanceIds: [], occurrencePaths: [] });
    const row = groups.get(key);
    row.quantity++;
    row.instanceIds.push(instance.id);
    row.occurrencePaths.push([...instance.occurrencePath]);
  }
  const rows = [...groups.values()].sort((a, b) => compare(a.partNumber, b.partNumber) || compare(a.revision, b.revision) || compare(a.configurationKey, b.configurationKey) || compare(a.partId, b.partId));
  return rows.map((row, index) => ({ ...row, itemNumber: index + 1 }));
}

function pnDiagnostics(project, rows) {
  const byPn = new Map();
  const definitions = [
    ...project.partDefinitions.map((entry) => studioBomIdentity(entry, {}, 'part', project)),
    ...(project.assemblyDefinitions || []).map((entry) => studioBomIdentity(entry, {}, 'assembly')),
    ...rows,
  ];
  for (const row of definitions) {
    const pn = row.partNumber.toLocaleUpperCase('en');
    if (!byPn.has(pn)) byPn.set(pn, new Set());
    byPn.get(pn).add(row.definitionKind + ':' + row.definitionId);
  }
  return [...byPn].filter(([, ids]) => ids.size > 1).sort(([a], [b]) => compare(a, b)).map(([partNumber, ids]) => ({ code: 'BOM_PN_CONFLICT', partNumber, definitionIds: [...ids].sort(compare), message: 'PN ' + partNumber + ' identifies different definitions. Rows remain separate.' }));
}

function occurrenceResolver(project, solution) {
  const assemblies = new Map((project.assemblyDefinitions || []).map((entry) => [entry.id, entry]));
  const generated = new WeakMap();
  function sourceId(current, id) {
    if (!current) return id;
    if (!generated.has(current)) {
      const ids = new Map();
      const direct = new Set((current.assembly?.occurrences || []).map((entry) => entry.id));
      for (const leaf of current.leafOccurrences || []) {
        const first = leaf.occurrencePath?.[0];
        if (!direct.has(first) && leaf.patternInstance) ids.set(first, leaf.patternInstance.sourceOccurrenceId);
      }
      generated.set(current, ids);
    }
    return generated.get(current).get(id) || id;
  }
  return (path) => {
    let current = solution;
    let assembly = assemblies.get(solution.assembly?.id);
    let occurrence;
    for (const id of path) {
      const originalId = sourceId(current, id);
      occurrence = assembly?.occurrences?.find((entry) => entry.id === originalId);
      if (!occurrence) return null;
      if (occurrence.definition.kind === 'assembly') {
        assembly = assemblies.get(occurrence.definition.assemblyId);
        current = current?.subassemblies?.get(originalId);
      }
    }
    return occurrence;
  };
}

export function createStudioBom(project, options = {}) {
  const parts = new Map(project.partDefinitions.map((part) => [part.id, part]));
  if (project.rootDocument.kind === 'part' && !options.assemblySolution && !options.assemblyId) {
    const part = parts.get(project.rootDocument.partId);
    if (!part) throw new Error('The active part definition is missing.');
    const row = { ...studioBomIdentity(part, {}, 'part', project), itemNumber: 1, quantity: 1, instanceIds: [part.id], occurrencePaths: [[]], depth: 0 };
    return { schema: 'datumleaf.bom/v1', flatRows: [row], hierarchyRows: [row], excludedRows: [], diagnostics: pnDiagnostics(project, [row]), includedQuantity: 1 };
  }
  const assemblyId = options.assemblyId || options.assemblySolution?.assembly?.id || project.rootDocument.assemblyId;
  const solution = options.assemblySolution || solveStudioV5Assembly(project, assemblyId, { enumerateOnly: true });
  const resolveOccurrence = occurrenceResolver(project, solution);
  const included = [];
  const excluded = [];
  const seen = new Set();
  for (const leaf of solution.leafOccurrences || []) {
    if (leaf.suppressed || leaf.definition?.kind !== 'part') continue;
    const part = parts.get(leaf.definition.partId);
    if (!part) throw new Error('BOM references a missing part definition: ' + leaf.definition.partId);
    if (seen.has(leaf.id)) throw new Error('BOM occurrence identity is ambiguous: ' + leaf.id);
    seen.add(leaf.id);
    const instance = { ...leaf, identity: studioBomIdentity(part, leaf.parameterOverrides || {}, 'part', project) };
    (leaf.bomExcluded ? excluded : included).push(instance);
  }
  const flatRows = groupParts(included);
  const excludedRows = groupParts(excluded).map((row) => ({ ...row, key: 'excluded:' + row.key, excluded: true, excludedQuantity: row.quantity, quantity: 0 }));
  const hierarchy = new Map();
  const assemblies = new Map(project.assemblyDefinitions.map((entry) => [entry.id, entry]));
  for (const instance of [...included].sort((a, b) => compare(a.id, b.id))) {
    const path = instance.occurrencePath;
    for (let depth = 0; depth < path.length - 1; depth++) {
      const prefix = path.slice(0, depth + 1);
      const key = keyOf(prefix);
      if (hierarchy.has(key)) continue;
      const occurrence = resolveOccurrence(prefix);
      const definition = assemblies.get(occurrence?.definition?.assemblyId);
      if (!definition) continue;
      hierarchy.set(key, { ...studioBomIdentity(definition, {}, 'assembly'), key, parentKey: keyOf(prefix.slice(0, -1)), depth, quantity: 1, instanceIds: [prefix.join('/')], occurrencePaths: [prefix], occurrenceName: occurrence.name });
    }
    const parent = path.slice(0, -1);
    const key = keyOf([parent, instance.identity.key]);
    if (!hierarchy.has(key)) hierarchy.set(key, { ...instance.identity, key, parentKey: keyOf(parent), depth: parent.length, quantity: 0, instanceIds: [], occurrencePaths: [] });
    const row = hierarchy.get(key);
    row.quantity++;
    row.instanceIds.push(instance.id);
    row.occurrencePaths.push([...path]);
  }
  const children = new Map();
  for (const row of hierarchy.values()) {
    if (!children.has(row.parentKey)) children.set(row.parentKey, []);
    children.get(row.parentKey).push(row);
  }
  const hierarchyRows = [];
  function appendChildren(parentKey) {
    for (const row of (children.get(parentKey) || []).sort((a, b) => compare(a.partNumber, b.partNumber) || compare(a.key, b.key))) {
      hierarchyRows.push({ ...row, itemNumber: hierarchyRows.length + 1 });
      if (row.definitionKind === 'assembly') appendChildren(row.key);
    }
  }
  appendChildren('[]');
  const diagnostics = pnDiagnostics(project, [...flatRows, ...excludedRows]);
  return { schema: 'datumleaf.bom/v1', flatRows, hierarchyRows, excludedRows, diagnostics, includedQuantity: included.length };
}

function text(value, label, max = 180) {
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u001f]/u.test(value)) throw new Error(label + ' must be text without control characters, up to ' + max + ' characters.');
  return value.trim();
}

export function updateStudioBomDefinition(project, reference, patch) {
  const candidate = structuredClone(project);
  const definitions = reference.kind === 'part' ? candidate.partDefinitions : reference.kind === 'assembly' ? candidate.assemblyDefinitions : [];
  const definition = definitions.find((entry) => entry.id === reference.id);
  if (!definition) throw new Error('The selected definition no longer exists.');
  const allowed = new Set(['name', 'partNumber', 'revision', 'material', 'manufacturerModel', 'classification', 'properties']);
  for (const key of Object.keys(patch)) if (!allowed.has(key)) throw new Error('Unsupported engineering property: ' + key);
  definition.metadata ||= {};
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'properties') {
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 100) throw new Error('Custom properties require an object with at most 100 entries.');
      const entries = Object.entries(value).map(([name, item]) => {
        const key = text(name, 'Property name', 120);
        if (!key || ['__proto__', 'prototype', 'constructor'].includes(key)) throw new Error('Invalid custom property name.');
        if (!['string', 'number', 'boolean'].includes(typeof item) || (typeof item === 'number' && !Number.isFinite(item))) throw new Error('Custom properties accept text, finite numbers, or booleans.');
        return [key, typeof item === 'string' ? text(item, 'Property value', 1000) : item];
      });
      if (new Set(entries.map(([key]) => key)).size !== entries.length) throw new Error('Custom property names must be unique.');
      definition.metadata.properties = Object.fromEntries(entries);
    } else {
      const checked = text(value, key);
      if (key === 'name') {
        if (!checked) throw new Error('Name cannot be empty.');
        definition.name = checked;
      } else definition.metadata[key] = checked;
    }
  }
  return prepareStudioV5Project(candidate);
}

export function setStudioBomOccurrenceReference(project, assemblyId, occurrenceId, excluded) {
  return setStudioBomOccurrenceState(project, assemblyId, occurrenceId, { reference: excluded });
}

export function setStudioBomOccurrenceState(project, assemblyId, occurrenceId, state) {
  for (const [key, value] of Object.entries(state)) {
    if (!['reference', 'suppressed'].includes(key) || typeof value !== 'boolean') throw new Error('Occurrence state accepts boolean reference and suppressed fields.');
  }
  const candidate = structuredClone(project);
  const occurrence = candidate.assemblyDefinitions.find((entry) => entry.id === assemblyId)?.occurrences.find((entry) => entry.id === occurrenceId);
  if (!occurrence) throw new Error('Choose a persisted occurrence. Materialize generated pattern instances before editing them individually.');
  if ('reference' in state) occurrence.extensions = { ...occurrence.extensions, bom: { ...occurrence.extensions?.bom, exclude: state.reference } };
  if ('suppressed' in state) occurrence.suppressed = state.suppressed;
  return prepareStudioV5Project(candidate);
}

export function studioBomCsv(rows) {
  const cell = (value) => {
    const raw = String(value ?? '');
    const safe = /^[=+\-@\t\r]/u.test(raw) ? "'" + raw : raw;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const weights=rows.some(row=>Object.hasOwn(row,'massG'));
  const header=['Level','Definition ID','PN','Name','Quantity','Revision','Material','Manufacturer model','Classification','Custom properties'];
  if(weights)header.push('Body ID','Mass (g)','Overlap');
  const lines=rows.map(row=>{
    const values=[row.depth||0,row.definitionId,row.partNumber,row.name,row.quantity,row.revision,row.material,row.manufacturerModel,row.classification,JSON.stringify(row.properties)];
    if(weights)values.push(row.bodyId||'',row.massG==null?'':Number(row.massG.toPrecision(10)),row.overlap?'請檢查重疊':'');
    return values;
  });
  return '\ufeff'+[header,...lines].map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
}
