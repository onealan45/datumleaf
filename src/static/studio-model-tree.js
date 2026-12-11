// The tree's logical rows stay independent of its mounted DOM. Search and
// keyboard navigation therefore address the complete model at every scale.
export const modelTreeSearchTerms = value => String(value || '').trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
export const modelTreeTextMatches = (text, terms) => terms.every(term => String(text).toLocaleLowerCase().includes(term));

// Resolve the authored owner of a rendered leaf without treating a generated
// occurrence or a stale path as an editable child of the active assembly.
export function assemblyOccurrenceOwner(project, occurrencePath) {
  if (project?.rootDocument?.kind !== 'assembly' || !Array.isArray(occurrencePath) || !occurrencePath.length) return null;
  let assembly = project.assemblyDefinitions.find(entry => entry.id === project.rootDocument.assemblyId);
  const visited = new Set();
  for (let index = 0; index < occurrencePath.length; index++) {
    if (!assembly || visited.has(assembly.id)) return null;
    visited.add(assembly.id);
    const matches = assembly.occurrences.filter(entry => entry.id === occurrencePath[index]);
    if (matches.length !== 1) return null;
    const occurrence = matches[0];
    if (index === occurrencePath.length - 1) return { assemblyId: assembly.id, occurrenceId: occurrence.id };
    if (occurrence.definition.kind !== 'assembly') return null;
    assembly = project.assemblyDefinitions.find(entry => entry.id === occurrence.definition.assemblyId);
  }
  return null;
}

export function createAssemblyTreeRows({ assembly, bodyResults, partDefinitions, assemblyDefinitions, isExpanded }) {
  const names = new Map([...partDefinitions, ...assemblyDefinitions].map(entry => [entry.id, entry.name]));
  const rootResults = new Map(), patternResults = new Map();
  const addResult = (map, id, result) => {
    if (!id) return;
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(result);
  };
  for (const result of bodyResults) {
    addResult(rootResults, result.occurrenceInstance?.occurrencePath?.[0], result);
    addResult(patternResults, result.occurrenceInstance?.patternInstance?.patternId, result);
  }
  const rows = [];
  const add = (row, words) => {
    row.searchText = words.filter(value => value != null).join(' ').toLocaleLowerCase();
    rows.push(row);
    return row;
  };
  const leaves = (parent, results) => {
    const groups = new Map();
    for (const result of results) addResult(groups, result.occurrenceInstance?.occurrenceId, result);
    parent.childCount = groups.size;
    let position = 0;
    for (const [id, bodies] of groups) add({ kind: 'runtime', id, key: parent.key + '/runtime:' + id,
      parentKey: parent.key, level: 2, position: ++position, setSize: groups.size, results: bodies,
      bodyIds: bodies.map(body => body.bodyId) }, [id, ...bodies.flatMap(body =>
      [body.bodyName, body.bodyId, body.sourceBodyId, body.occurrenceInstance?.definition?.partId])]);
  };
  for (const occurrence of assembly.occurrences) {
    const definitionName = names.get(occurrence.definition.partId || occurrence.definition.assemblyId);
    const row = add({ kind: 'occurrence', id: occurrence.id, key: 'occurrence:' + occurrence.id, level: 1,
      record: occurrence, definitionName, expanded: isExpanded(occurrence) },
    [occurrence.id, occurrence.name, definitionName, occurrence.definition.partId, occurrence.definition.assemblyId]);
    leaves(row, rootResults.get(occurrence.id) || []);
  }
  for (const pattern of assembly.occurrencePatterns) {
    const row = add({ kind: 'pattern', id: pattern.id, key: 'pattern:' + pattern.id, level: 1,
      record: pattern, expanded: true }, [pattern.id, pattern.name, pattern.kind]);
    leaves(row, patternResults.get(pattern.id) || []);
  }
  for (const group of assembly.extensions?.smartFasteners?.groups || []) add({ kind: 'smart-fastener',
    id: group.id, key: 'smart-fastener:' + group.id, level: 1, record: group }, [group.id, group.name, group.target.designation]);
  for (const feature of assembly.extensions?.assemblyFeatures?.features || []) add({ kind: 'assembly-feature',
    id: feature.id, key: 'assembly-feature:' + feature.id, level: 1, record: feature }, [feature.id, feature.name, feature.kind]);
  const roots = rows.filter(row => !row.parentKey);
  roots.forEach((row, index) => { row.position = index + 1; row.setSize = roots.length; });
  return rows;
}

export function filterModelTreeRows(rows, query = '', collapsedSearchKeys = new Set()) {
  const terms = modelTreeSearchTerms(query), byKey = new Map(rows.map(row => [row.key, row]));
  const matched = new Set(), included = new Set();
  if (terms.length) for (const row of rows) {
    if (!modelTreeTextMatches(row.searchText, terms)) continue;
    matched.add(row.key);
    let current = row;
    while (current && !included.has(current.key)) {
      included.add(current.key);
      current = byKey.get(current.parentKey);
    }
  }
  return { matchedCount: terms.length ? matched.size : rows.length, rows: rows.filter(row => {
    if (terms.length && !included.has(row.key)) return false;
    let parent = byKey.get(row.parentKey);
    while (parent) {
      if (terms.length ? collapsedSearchKeys.has(parent.key) : parent.expanded === false) return false;
      parent = byKey.get(parent.parentKey);
    }
    return true;
  }) };
}

export function layoutModelTreeRows(rows, { regularHeight = 40, leafHeight = 28 } = {}) {
  const offsets = new Float64Array(rows.length + 1), indexByKey = new Map();
  rows.forEach((row, index) => {
    indexByKey.set(row.key, index);
    offsets[index + 1] = offsets[index] + (row.kind === 'runtime' ? leafHeight : regularHeight);
  });
  return { rows, offsets, indexByKey, totalHeight: offsets.at(-1) };
}

export function modelTreeWindow(layout, scrollTop, viewportHeight, overscan = 5) {
  const { rows, offsets } = layout;
  const indexAt = offset => {
    let low = 0, high = rows.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (offsets[middle + 1] <= offset) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const top = Math.max(0, scrollTop), bottom = Math.max(top, scrollTop + viewportHeight);
  return { start: Math.max(0, indexAt(top) - overscan), end: Math.min(rows.length, indexAt(bottom) + overscan + 1) };
}
