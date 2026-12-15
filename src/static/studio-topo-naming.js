import { derivePersistentVertexNames } from './studio-topology-vertices.js';
import { studioSha256TextHex } from './studio-sha256.js';


export const TOPOLOGY_NAMING_ERROR_CODES = Object.freeze({
  ambiguousIdentity: 'TOPOLOGY_NAMING_AMBIGUOUS_IDENTITY',
  ambiguousSuffix: 'TOPOLOGY_NAMING_AMBIGUOUS_SUFFIX',
});

export class TopologyNamingError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'TopologyNamingError';
    this.code = code;
    for (const [key, value] of Object.entries(details)) this[key] = value;
  }
}

export function strictTopologySuffixOrder(baseName, candidates, _keyOf, topologyKind = 'topology') {
  if (candidates.length > 1) {
    throw new TopologyNamingError(
      TOPOLOGY_NAMING_ERROR_CODES.ambiguousSuffix,
      'Persistent ' + topologyKind + ' name "' + baseName + '" has ' + candidates.length
        + ' exact candidates without authoritative suffix provenance.',
      {
        reason: 'multiple-exact-candidates-without-provenance',
        topologyKind,
        persistentBaseName: baseName,
        candidateCount: candidates.length,
      },
    );
  }
  return candidates.map((candidate) => ({ candidate, key: '' }));
}

export function createStudioTopoNaming(rc) {
  const oc = rc.getOC();

  const safeDelete = (value) => { try { value?.delete(); } catch {} };


  function drainList(list) {
    const shapes = [];
    if (!list) return shapes;
    const copy = new oc.TopTools_ListOfShape_1();
    let assigned = null;
    try {
      assigned = copy.Assign(list);
      while (copy.Size() > 0) { shapes.push(copy.First_1()); copy.RemoveFirst(); }
    } catch (error) {
      shapes.forEach(safeDelete);
      throw error;
    } finally { safeDelete(assigned); safeDelete(copy); safeDelete(list); }
    return shapes;
  }

  const historyOf = (builder, strict = false) => ({
    isDeleted(face) {
      if (strict) return builder.IsDeleted(face);
      try { return builder.IsDeleted(face); } catch { return false; }
    },
    modified(face) {
      if (strict) return drainList(builder.Modified(face));
      try { return drainList(builder.Modified(face)); } catch { return []; }
    },
    generated(subshape) {
      if (strict) return drainList(builder.Generated(subshape));
      try { return drainList(builder.Generated(subshape)); } catch { return []; }
    },
  });


  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => Math.hypot(a[0], a[1], a[2]);
  const normalize = (a) => { const l = norm(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  const POSITION_TOLERANCE = 1e-4;
  const DIRECTION_TOLERANCE = 1 - 1e-6;

  function exactSubshapeWrappers(shape, kind) {
    const shapeKind = kind === 'face'
      ? oc.TopAbs_ShapeEnum.TopAbs_FACE
      : kind === 'edge'
        ? oc.TopAbs_ShapeEnum.TopAbs_EDGE
        : oc.TopAbs_ShapeEnum.TopAbs_VERTEX;
    const explorer = new oc.TopExp_Explorer_2(
      shape.wrapped,
      shapeKind,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE,
    );
    const wrappers = [];
    const exactShapes = new Map();
    try {
      while (explorer.More()) {
        let current = null;
        let wrapper = null;
        try {
          current = explorer.Current();
          const key = current.HashCode(2147483647);
          const bucket = exactShapes.get(key) || [];
          if (!bucket.some((candidate) => candidate.IsSame(current))) {
            wrapper = rc.cast(current);
            wrappers.push(wrapper);
            bucket.push(wrapper.wrapped);
            exactShapes.set(key, bucket);
            wrapper = null;
          }
        } finally {
          safeDelete(wrapper);
          safeDelete(current);
        }
        explorer.Next();
      }
      return wrappers;
    } catch (error) {
      for (const wrapper of wrappers) safeDelete(wrapper);
      throw error;
    } finally {
      safeDelete(explorer);
    }
  }

  const exactFaces = (shape) => exactSubshapeWrappers(shape, 'face');
  const exactEdges = (shape) => exactSubshapeWrappers(shape, 'edge');
  const exactVertices = (shape) => exactSubshapeWrappers(shape, 'vertex');
  const disposeWrappers = (wrappers) => { for (const wrapper of wrappers || []) safeDelete(wrapper); };

  function exactIndex(values, wrappedOf = (value) => value.wrapped) {
    const buckets = new Map();
    for (const value of values) {
      const key = wrappedOf(value).HashCode(2147483647);
      const bucket = buckets.get(key) || [];
      bucket.push(value);
      buckets.set(key, bucket);
    }
    return (wrapped) => (buckets.get(wrapped.HashCode(2147483647)) || [])
      .filter((candidate) => wrappedOf(candidate).IsSame(wrapped));
  }

  function exactEntryName(candidate, table, wrapperKey, topologyKind, resolve = null) {
    const candidateWrapped = candidate?.wrapped || candidate;
    const matches = resolve ? resolve(candidateWrapped) : (table || []).filter((entry) => {
      try { return entry[wrapperKey].wrapped.IsSame(candidateWrapped); } catch { return false; }
    });
    if (!matches.length) return null;
    const names = [...new Set(matches.map((entry) => entry.name))].sort();
    if (matches.length !== 1 || names.length !== 1) {
      throw new TopologyNamingError(
        TOPOLOGY_NAMING_ERROR_CODES.ambiguousIdentity,
        'One exact ' + topologyKind + ' is associated with multiple persistent-name entries.',
        {
          reason: 'multiple-names-for-exact-subshape',
          topologyKind,
          candidateCount: matches.length,
          persistentNames: names,
        },
      );
    }
    return names[0];
  }


  function disposeTable(table) {
    for (const entry of table || []) safeDelete(entry.face);
    for (const entry of table?.explicitEdgeTable || []) safeDelete(entry.edge);
    for (const entry of table?.explicitVertexTable || []) safeDelete(entry.vertex);
  }

  function validatedExplicitTable(shape, sourceTable, kind) {
    const wrapperKey = kind === 'edge' ? 'edge' : 'vertex';
    const candidates = kind === 'edge' ? exactEdges(shape) : exactVertices(shape);
    const table = [];
    table.diagnostics = [...(sourceTable?.diagnostics || [])];
    try {
      const names = new Set();
      const claimed = new Set();
      const resolve = exactIndex(candidates);
      for (const entry of sourceTable || []) {
        if (typeof entry?.name !== 'string' || !entry.name || names.has(entry.name) || !entry?.[wrapperKey]?.wrapped) {
          throw new TopologyNamingError(
            TOPOLOGY_NAMING_ERROR_CODES.ambiguousIdentity,
            'An explicit persistent ' + kind + ' table is malformed or contains duplicate names.',
            { reason: 'invalid-explicit-table-entry', topologyKind: kind },
          );
        }
        const matches = resolve(entry[wrapperKey].wrapped);
        if (matches.length !== 1 || claimed.has(matches[0])) {
          throw new TopologyNamingError(
            TOPOLOGY_NAMING_ERROR_CODES.ambiguousIdentity,
            'An explicit persistent ' + kind + ' name does not own exactly one exact subshape.',
            {
              reason: matches.length === 1 ? 'multiple-explicit-names-for-exact-subshape' : 'stale-explicit-subshape',
              topologyKind: kind,
              persistentName: entry.name,
              candidateCount: matches.length,
            },
          );
        }
        names.add(entry.name);
        claimed.add(matches[0]);
        table.push({ name: entry.name, [wrapperKey]: matches[0].clone() });
      }
      return { table, complete: table.length === candidates.length };
    } catch (error) {
      for (const entry of table) safeDelete(entry[wrapperKey]);
      throw error;
    } finally {
      disposeWrappers(candidates);
    }
  }

  const stripSplitSuffix = (name) => name.replace(/#\d+$/, '');

  function splitFaceNames(base, outputs, anchors) {
    if (!anchors.length) return null;
    const ownership = [];
    try {
      for (const anchor of anchors) {
        for (const edge of exactEdges(anchor.face)) ownership.push({ edge, name:anchor.name });
      }
      const resolve = exactIndex(ownership,entry=>entry.edge.wrapped);
      const ids = [];
      for (const face of outputs) {
        const edges = exactEdges(face);
        try {
          const neighbours = new Set();
          for (const edge of edges) {
            const supports=resolve(edge.wrapped);
            if (supports.length>1) return null;
            if (supports.length) neighbours.add(supports[0].name);
          }
          if (!neighbours.size) return null;
          const id=base+':adjacent:'+studioSha256TextHex(JSON.stringify([...neighbours].sort()));
          if (ids.includes(id)) return null;
          ids.push(id);
        } finally { disposeWrappers(edges); }
      }
      return ids;
    } finally { disposeWrappers(ownership.map(entry=>entry.edge)); }
  }

  function propagateTables(history, tables, resultShape, options = {}) {
    const pairs = [];
    const outputRegistry = [];
    const registerOutput = (topoShape) => {
      let found = outputRegistry.find((candidate) => candidate.wrapped.IsSame(topoShape));
      if (!found) { found = rc.cast(topoShape); outputRegistry.push(found); }
      return found;
    };
    let resultFaces = null;
    const facesOfResult = () => (resultFaces ||= exactFaces(resultShape));
    const kept = new Set();
    let returned = false;
    try {
      let order = 0;
      for (const table of tables) {
        for (const { name, face } of table || []) {
          const topo = face.wrapped;
          order++;
          if (history.isDeleted(topo)) continue;
          const outputs = history.modified(topo);
          if (!outputs.length && options.generatedFallback) {
            const generated = history.generated(topo);
            outputs.push(...generated);
          }
          if (outputs.length) {
            for (const output of outputs) {
              try { pairs.push({ name, order, output: registerOutput(output) }); }
              finally { safeDelete(output); }
            }
            continue;
          }
          const survivor = facesOfResult().find((candidate) => candidate.wrapped.IsSame(topo));
          if (survivor) pairs.push({ name, order, output: registerOutput(survivor.wrapped) });
        }
      }
      const candidates = [];
      for (const output of outputRegistry) {
        const contributors = pairs.filter((pair) => pair.output === output).sort((a, b) => a.order - b.order);
        const uniqueNames = [...new Set(contributors.map((pair) => pair.name))];
        if (!uniqueNames.length) continue;
        let name;
        if (uniqueNames.length === 1) name = uniqueNames[0];
        else {
          const bases = [...new Set(uniqueNames.map(stripSplitSuffix))];
          name = bases.length === 1 ? bases[0] : uniqueNames[0];
        }
        candidates.push({ name, output });
      }
      const byName = new Map();
      for (const candidate of candidates) {
        if (!byName.has(candidate.name)) byName.set(candidate.name, []);
        byName.get(candidate.name).push(candidate.output);
      }
      const next = [];
      next.diagnostics = tables.flatMap((table) => table?.diagnostics || []);
      for (const [name, outputs] of byName) {
        if (outputs.length === 1) {
          next.push({ name, face: outputs[0] });
          kept.add(outputs[0]);
          continue;
        }
        if (options.boolean) {
          const anchors = candidates.filter(item=>byName.get(item.name).length===1)
            .map(item=>({name:item.name,face:item.output}));
          const identities = splitFaceNames(name,outputs,anchors);
          if (identities) {
            outputs.forEach((face,i)=>{ next.push({name:identities[i],face}); kept.add(face); });
            continue;
          }
        }
        next.diagnostics.push({
          severity: 'error',
          code: TOPOLOGY_NAMING_ERROR_CODES.ambiguousSuffix,
          reason: 'multiple-exact-candidates-without-provenance',
          topologyKind: 'face',
          persistentBaseName: name,
          candidateCount: outputs.length,
        });
      }
      const counts = new Map();
      for (const entry of next) counts.set(entry.name, (counts.get(entry.name) || 0) + 1);
      const duplicateNames = [...counts.entries()]
        .filter(([, count]) => count !== 1)
        .map(([name]) => name)
        .sort();
      if (duplicateNames.length) {
        throw new TopologyNamingError(
          TOPOLOGY_NAMING_ERROR_CODES.ambiguousIdentity,
          'Persistent face propagation produced duplicate names.',
          { reason: 'duplicate-propagated-name', topologyKind: 'face', persistentNames: duplicateNames },
        );
      }
      returned = true;
      return next;
    } finally {
      disposeWrappers(resultFaces);
      for (const output of outputRegistry) if (!returned || !kept.has(output)) safeDelete(output);
    }
  }

  const explicitTopology = Object.freeze({
    edge: Object.freeze({ tableKey: 'explicitEdgeTable', wrapperKey: 'edge', shapeType: oc.TopAbs_ShapeEnum.TopAbs_EDGE }),
    vertex: Object.freeze({ tableKey: 'explicitVertexTable', wrapperKey: 'vertex', shapeType: oc.TopAbs_ShapeEnum.TopAbs_VERTEX }),
  });

  function propagatedExplicitTable(history, tables, resultShape, kind) {
    const info = explicitTopology[kind];
    const ownsOverlay = tables.some((table) =>
      table && Object.prototype.hasOwnProperty.call(table, info.tableKey));
    if (!ownsOverlay) return null;
    const resultCandidates = kind === 'edge' ? exactEdges(resultShape) : exactVertices(resultShape);
    const sourceEntries = tables.flatMap((table) => table?.[info.tableKey] || []);
    const next = [];
    next.diagnostics = tables.flatMap((table) => table?.[info.tableKey]?.diagnostics || []);
    const sourceNames = new Set();
    const sourceShapes = [];
    const claimedOutputs = [];
    try {
      for (const entry of sourceEntries) {
        const source = entry?.[info.wrapperKey];
        if (typeof entry?.name !== 'string' || !entry.name || !source?.wrapped) {
          throw new TopologyNamingError(
            TOPOLOGY_NAMING_ERROR_CODES.ambiguousIdentity,
            'An explicit persistent ' + kind + ' propagation entry is malformed.',
            { reason: 'invalid-explicit-propagation-entry', topologyKind: kind },
          );
        }
        if (sourceNames.has(entry.name)) {
          throw new TopologyNamingError(
            TOPOLOGY_NAMING_ERROR_CODES.ambiguousIdentity,
            'An explicit persistent ' + kind + ' name occurs more than once in the operation inputs.',
            { reason: 'duplicate-explicit-input-name', topologyKind: kind, persistentName: entry.name },
          );
        }
        if (sourceShapes.some((candidate) => candidate.wrapped.IsSame(source.wrapped))) {
          throw new TopologyNamingError(
            TOPOLOGY_NAMING_ERROR_CODES.ambiguousIdentity,
            'One exact input ' + kind + ' owns more than one explicit persistent name.',
            { reason: 'multiple-explicit-names-for-input-subshape', topologyKind: kind, persistentName: entry.name },
          );
        }
        sourceNames.add(entry.name);
        sourceShapes.push(source);

        const survivors = resultCandidates.filter((candidate) =>
          candidate.wrapped.IsSame(source.wrapped));
        if (survivors.length > 1) {
          throw new TopologyNamingError(
            TOPOLOGY_NAMING_ERROR_CODES.ambiguousIdentity,
            'One explicit persistent ' + kind + ' survives as several exact result subshapes.',
            {
              reason: 'multiple-exact-survivors',
              topologyKind: kind,
              persistentName: entry.name,
              candidateCount: survivors.length,
            },
          );
        }

        let output = survivors[0] || null;
        if (!output) {
          const modified = history.modified(source.wrapped);
          const modifiedMatches = [];
          try {
            for (const raw of modified) {
              if (raw.ShapeType() !== info.shapeType) continue;
              const matches = resultCandidates.filter((candidate) =>
                candidate.wrapped.IsSame(raw));
              if (matches.length > 1) {
                throw new TopologyNamingError(
                  TOPOLOGY_NAMING_ERROR_CODES.ambiguousIdentity,
                  'OCCT history resolved one explicit persistent ' + kind + ' output more than once.',
                  {
                    reason: 'modified-output-membership-ambiguous',
                    topologyKind: kind,
                    persistentName: entry.name,
                    candidateCount: matches.length,
                  },
                );
              }
              if (matches.length === 1 && !modifiedMatches.some((candidate) =>
                candidate.wrapped.IsSame(matches[0].wrapped))) modifiedMatches.push(matches[0]);
            }
          } finally {
            for (const raw of modified) safeDelete(raw);
          }
          if (modifiedMatches.length > 1 && kind === 'edge' && history.rederiveSplitEdges) continue;
          if (modifiedMatches.length > 1) {
            throw new TopologyNamingError(
              TOPOLOGY_NAMING_ERROR_CODES.ambiguousSuffix,
              'OCCT history split one explicit persistent ' + kind + ' into several exact result subshapes.',
              {
                reason: 'explicit-history-split',
                topologyKind: kind,
                persistentName: entry.name,
                candidateCount: modifiedMatches.length,
              },
            );
          }
          output = modifiedMatches[0] || null;
        }
        if (!output) {
          const generated = history.generated(source.wrapped);
          for (const raw of generated) safeDelete(raw);
          continue;
        }
        if (claimedOutputs.some((candidate) => candidate.wrapped.IsSame(output.wrapped))) {
          throw new TopologyNamingError(
            TOPOLOGY_NAMING_ERROR_CODES.ambiguousIdentity,
            'Several explicit persistent ' + kind + ' names resolve to one exact result subshape.',
            { reason: 'explicit-output-already-claimed', topologyKind: kind, persistentName: entry.name },
          );
        }
        claimedOutputs.push(output);
        next.push({ name: entry.name, [info.wrapperKey]: output.clone() });
      }
      return next;
    } catch (error) {
      for (const entry of next) safeDelete(entry[info.wrapperKey]);
      throw error;
    } finally {
      disposeWrappers(resultCandidates);
    }
  }

  function propagateExplicitTopology(history, tables, resultShape) {
    const overlays = { edges: null, vertices: null };
    try {
      overlays.edges = propagatedExplicitTable(history, tables, resultShape, 'edge');
      overlays.vertices = propagatedExplicitTable(history, tables, resultShape, 'vertex');
      return overlays;
    } catch (error) {
      for (const entry of overlays.edges || []) safeDelete(entry.edge);
      for (const entry of overlays.vertices || []) safeDelete(entry.vertex);
      throw error;
    }
  }

  function attachExplicitTopology(names, history, tables, resultShape) {
    const overlays = propagateExplicitTopology(history, tables, resultShape);
    if (overlays.edges !== null) names.explicitEdgeTable = overlays.edges;
    if (overlays.vertices !== null) names.explicitVertexTable = overlays.vertices;
    return names;
  }

  function prefixTable(table, prefix) {
    const prefixed = (table || []).map(({ name, face }) => ({ name: prefix + name, face: face.clone() }));
    prefixed.diagnostics = [...(table?.diagnostics || [])];
    if (table?.explicitEdgeTable) {
      prefixed.explicitEdgeTable = table.explicitEdgeTable.map(({ name, edge }) => ({
        name: prefix + name,
        edge: edge.clone(),
      }));
    }
    if (table?.explicitVertexTable) {
      prefixed.explicitVertexTable = table.explicitVertexTable.map(({ name, vertex }) => ({
        name: prefix + name,
        vertex: vertex.clone(),
      }));
    }
    return prefixed;
  }

  function transformExplicitTable(builder, resultShape, sourceTable, kind) {
    if (!sourceTable) return null;
    const wrapperKey = kind === 'edge' ? 'edge' : 'vertex';
    const candidates = kind === 'edge' ? exactEdges(resultShape) : exactVertices(resultShape);
    const table = [];
    table.diagnostics = [...(sourceTable.diagnostics || [])];
    try {
      const claimed = [];
      for (const entry of sourceTable) {
        let raw = null;
        try {
          raw = builder.ModifiedShape(entry[wrapperKey].wrapped);
          const matches = candidates.filter((candidate) => candidate.wrapped.IsSame(raw));
          if (matches.length !== 1 || claimed.some((candidate) => candidate.wrapped.IsSame(matches[0].wrapped))) {
            throw new TopologyNamingError(
              TOPOLOGY_NAMING_ERROR_CODES.ambiguousIdentity,
              'Transform history did not preserve one explicit persistent ' + kind + ' name one-to-one.',
              {
                reason: matches.length === 1 ? 'transform-explicit-output-already-claimed' : 'transform-explicit-history-mismatch',
                topologyKind: kind,
                persistentName: entry.name,
                candidateCount: matches.length,
              },
            );
          }
          claimed.push(matches[0]);
          table.push({ name: entry.name, [wrapperKey]: matches[0].clone() });
        } finally {
          safeDelete(raw);
        }
      }
      return table;
    } catch (error) {
      for (const entry of table) safeDelete(entry[wrapperKey]);
      throw error;
    } finally {
      disposeWrappers(candidates);
    }
  }


  function transformWithNames(shape, transformation, faceTable) {
    let builder = null;
    let rawResult = null;
    let resultShape = null;
    try {
      builder = new oc.BRepBuilderAPI_Transform_2(shape.wrapped, transformation.wrapped, true);
      if (!builder.IsDone()) throw new Error('Could not complete the transform operation');
      rawResult = builder.ModifiedShape(shape.wrapped);
      resultShape = rc.cast(rawResult);
      safeDelete(rawResult);
      rawResult = null;
      if (!resultShape) throw new Error('Could not transform as a 3d shape');
      const names = propagateTables(historyOf(builder, true), [faceTable], resultShape);
      let explicitEdges = null;
      try {
        explicitEdges = transformExplicitTable(
          builder,
          resultShape,
          faceTable?.explicitEdgeTable,
          'edge',
        );
        const explicitVertices = transformExplicitTable(
          builder,
          resultShape,
          faceTable?.explicitVertexTable,
          'vertex',
        );
        if (explicitEdges !== null) names.explicitEdgeTable = explicitEdges;
        if (explicitVertices !== null) names.explicitVertexTable = explicitVertices;
      } catch (error) {
        if (!names.explicitEdgeTable) for (const entry of explicitEdges || []) safeDelete(entry.edge);
        disposeTable(names);
        throw error;
      }
      return { shape: resultShape, names };
    } catch (error) {
      safeDelete(resultShape);
      throw error;
    } finally {
      safeDelete(rawResult);
      safeDelete(builder);
    }
  }

  function draftWithNames(shape, selectedFaces, faceTable, angleDegrees, neutralPlane) {
    let builder = null;
    let origin = null;
    let direction = null;
    let plane = null;
    let progress = null;
    let rawResult = null;
    let resultShape = null;
    try {
      builder = new oc.BRepOffsetAPI_DraftAngle_2(shape.wrapped);
      origin = new oc.gp_Pnt_2(neutralPlane.origin.wrapped.XYZ());
      direction = new oc.gp_Dir_3(neutralPlane.zDir.wrapped.XYZ());
      plane = new oc.gp_Pln_3(origin, direction);
      for (const face of selectedFaces) {
        builder.Add(face.wrapped, direction, angleDegrees * Math.PI / 180, plane, false);
        if (!builder.AddDone()) throw new Error('Could not add the selected face to the draft operation');
      }
      progress = new oc.Message_ProgressRange_1();
      builder.Build(progress);
      if (!builder.IsDone()) throw new Error('Could not complete the draft operation');
      rawResult = builder.ModifiedShape(shape.wrapped);
      resultShape = rc.cast(rawResult);
      safeDelete(rawResult);
      rawResult = null;
      if (!resultShape) throw new Error('Could not draft as a 3d shape');
      const history = historyOf(builder, true);
      const names = propagateTables(history, [faceTable], resultShape, { generatedFallback: true });
      try {
        attachExplicitTopology(names, history, [faceTable], resultShape);
      } catch (error) {
        disposeTable(names);
        throw error;
      }
      return { shape: resultShape, names };
    } catch (error) {
      safeDelete(resultShape);
      throw error;
    } finally {
      safeDelete(progress);
      safeDelete(rawResult);
      safeDelete(plane);
      safeDelete(direction);
      safeDelete(origin);
      safeDelete(builder);
    }
  }

  function shellWithNames(shape, selectedFaces, faceTable, thickness, tolerance = 1e-3) {
    let builder = null;
    let facesToRemove = null;
    let progress = null;
    let rawResult = null;
    let resultShape = null;
    try {
      facesToRemove = new oc.TopTools_ListOfShape_1();
      for (const face of selectedFaces) facesToRemove.Append_1(face.wrapped);
      progress = new oc.Message_ProgressRange_1();
      builder = new oc.BRepOffsetAPI_MakeThickSolid();
      builder.MakeThickSolidByJoin(
        shape.wrapped,
        facesToRemove,
        -thickness,
        tolerance,
        oc.BRepOffset_Mode.BRepOffset_Skin,
        false,
        false,
        oc.GeomAbs_JoinType.GeomAbs_Arc,
        false,
        progress,
      );
      if (!builder.IsDone()) throw new Error('Could not complete the shell operation');
      rawResult = builder.Shape();
      resultShape = rc.cast(rawResult);
      safeDelete(rawResult);
      rawResult = null;
      if (!resultShape) throw new Error('Could not shell as a 3d shape');
      const survivingTable = (faceTable || []).filter(({ face }) =>
        !selectedFaces.some((selected) => selected.wrapped.IsSame(face.wrapped)));
      survivingTable.diagnostics = [...(faceTable?.diagnostics || [])];
      const history = historyOf(builder, true);
      const names = propagateTables(history, [survivingTable], resultShape);
      try {
        attachExplicitTopology(names, history, [faceTable], resultShape);
      } catch (error) {
        disposeTable(names);
        throw error;
      }
      return { shape: resultShape, names };
    } catch (error) {
      safeDelete(resultShape);
      throw error;
    } finally {
      safeDelete(builder);
      safeDelete(rawResult);
      safeDelete(progress);
      safeDelete(facesToRemove);
    }
  }


  function booleanWithNames(kind, targetShape, toolShape, targetTable, toolTable) {
    const progress = new oc.Message_ProgressRange_1();
    let builder = null;
    let resultShape = null;
    let rawResult = null;
    try {
      builder =
        kind === 'fuse' ? new oc.BRepAlgoAPI_Fuse_3(targetShape.wrapped, toolShape.wrapped, progress)
        : kind === 'cut' ? new oc.BRepAlgoAPI_Cut_3(targetShape.wrapped, toolShape.wrapped, progress)
        : new oc.BRepAlgoAPI_Common_3(targetShape.wrapped, toolShape.wrapped, progress);
      builder.SimplifyResult(true, true, 1e-3);
      rawResult = builder.Shape();
      resultShape = rc.cast(rawResult);
      if (!resultShape) throw new Error('Could not ' + kind + ' as a 3d shape');
      const history = historyOf(builder, true);
      history.rederiveSplitEdges = true;
      const names = propagateTables(history, [targetTable, toolTable], resultShape, {boolean:true});
      try {
        attachExplicitTopology(names, history, [targetTable, toolTable], resultShape);
      } catch (error) {
        disposeTable(names);
        throw error;
      }
      return { shape: resultShape, names };
    } catch (error) {
      safeDelete(resultShape);
      throw error;
    } finally {
      safeDelete(rawResult);
      safeDelete(builder);
      safeDelete(progress);
    }
  }


  function planeGeometry(face) {
    const center = face.center;
    const normal = face.normalAt();
    try {
      return { origin: [center.x, center.y, center.z], normal: normalize([normal.x, normal.y, normal.z]) };
    } finally {
      safeDelete(normal);
      safeDelete(center);
    }
  }

  function cylinderGeometry(face) {
    let adaptor = null; let cylinder = null; let axis = null; let location = null; let direction = null;
    try {
      adaptor = new oc.BRepAdaptor_Surface_2(face.wrapped, true);
      cylinder = adaptor.Cylinder();
      axis = cylinder.Axis();
      location = axis.Location();
      direction = axis.Direction();
      return {
        radius: cylinder.Radius(),
        axisPoint: [location.X(), location.Y(), location.Z()],
        axisDirection: normalize([direction.X(), direction.Y(), direction.Z()]),
      };
    } catch { return null; }
    finally { safeDelete(direction); safeDelete(location); safeDelete(axis); safeDelete(cylinder); safeDelete(adaptor); }
  }

  const pointToLineDistance = (point, linePoint, lineDirection) => norm(cross(sub(point, linePoint), lineDirection));

  function constructionEnvelopeMatches(face, points) {
    let boundingBox = null;
    try {
      boundingBox = face?.boundingBox;
      const bounds = boundingBox?.bounds;
      if (
        !Array.isArray(bounds)
        || bounds.length !== 2
        || bounds.some((corner) => !Array.isArray(corner) || corner.length !== 3)
      ) return false;
      const expected = [0, 1, 2].map((axis) => [
        Math.min(...points.map((point) => point[axis])),
        Math.max(...points.map((point) => point[axis])),
      ]);
      const tolerance = Math.max(
        POSITION_TOLERANCE,
        ...expected.map(([low, high]) => Math.abs(high - low) * 1e-7),
      );
      return expected.every(([low, high], axis) =>
        Math.abs(bounds[0][axis] - low) <= tolerance
        && Math.abs(bounds[1][axis] - high) <= tolerance);
    } finally {
      safeDelete(boundingBox);
    }
  }

  function creationNamesForSweep(solidShape, context) {
    const { featureId, entities, toWorld, sweepDirection, capOffsets } = context;
    const names = [];
    names.diagnostics = [];
    const faces = exactFaces(solidShape);
    const claimed = new Set();
    const planeOrigin = toWorld([0, 0]);
    try {
      const surfaceByFace = new Map(faces.map((face) => {
        const type = face.geomType;
        return [face, { type, geometry: type === 'PLANE' ? planeGeometry(face) : type === 'CYLINDRE' ? cylinderGeometry(face) : null }];
      }));
      const capCandidates = [];
      for (const face of faces) {
        const surface = surfaceByFace.get(face);
        if (surface.type !== 'PLANE') continue;
        const { origin, normal } = surface.geometry;
        if (Math.abs(dot(normal, sweepDirection)) < DIRECTION_TOLERANCE) continue;
        capCandidates.push({ face, offset: dot(sub(origin, planeOrigin), sweepDirection) });
      }
      const capTolerance = Math.max(POSITION_TOLERANCE, Math.abs(capOffsets[1] - capOffsets[0]) * 1e-6);
      const splitCaps = [];
      for (const [index, role] of [[0, 'start'], [1, 'end']]) {
        const matches = capCandidates.filter((candidate) => Math.abs(candidate.offset - capOffsets[index]) < capTolerance);
        if (matches.length === 1 && !claimed.has(matches[0].face)) {
          names.push({ name: 'F' + featureId + ':cap:' + role, face: matches[0].face.clone() });
          claimed.add(matches[0].face);
        } else if (matches.length>1) {
          splitCaps.push({role,outputs:matches.map(match=>match.face)});
        }
      }

      const sideMatches = new Map();
      for (const entity of entities) {
        let matches = [];
        if (entity.kind === 'line') {
          const start = toWorld(entity.a2);
          const end = toWorld(entity.b2);
          const segment = sub(end, start);
          if (norm(segment) < POSITION_TOLERANCE) continue;
          const expectedNormal = normalize(cross(normalize(segment), sweepDirection));
          matches = faces.filter((face) => {
            const surface = surfaceByFace.get(face);
            if (surface.type !== 'PLANE' || claimed.has(face)) return false;
            const { origin, normal } = surface.geometry;
            if (Math.abs(dot(normal, expectedNormal)) < DIRECTION_TOLERANCE) return false;
            return Math.abs(dot(sub(start, origin), normal)) < POSITION_TOLERANCE
              && Math.abs(dot(sub(end, origin), normal)) < POSITION_TOLERANCE;
          });
          if (matches.length > 1) {
            const corners = [start, end].flatMap((point) => capOffsets.map((offset) => [
              point[0] + sweepDirection[0] * offset,
              point[1] + sweepDirection[1] * offset,
              point[2] + sweepDirection[2] * offset,
            ]));
            const envelopeMatches = matches.filter((face) => constructionEnvelopeMatches(face, corners));
            if (envelopeMatches.length) matches = envelopeMatches;
          }
        } else if (entity.kind === 'circle' || entity.kind === 'arc') {
          const center = toWorld(entity.center2);
          if (!(entity.radius > 0)) continue;
          matches = faces.filter((face) => {
            const surface = surfaceByFace.get(face);
            if (surface.type !== 'CYLINDRE' || claimed.has(face)) return false;
            const cylinder = surface.geometry;
            if (!cylinder) return false;
            return Math.abs(cylinder.radius - entity.radius) < POSITION_TOLERANCE
              && Math.abs(dot(cylinder.axisDirection, sweepDirection)) > DIRECTION_TOLERANCE
              && pointToLineDistance(center, cylinder.axisPoint, cylinder.axisDirection) < POSITION_TOLERANCE;
          });
        } else {
          continue;
        }
        if (matches.length) sideMatches.set(entity.id, matches);
      }
      const faceUses = new Map();
      for (const matches of sideMatches.values()) {
        for (const face of matches) faceUses.set(face, (faceUses.get(face) || 0) + 1);
      }
      for (const [entityId, matches] of sideMatches) {
        const unambiguous = matches.filter((face) => faceUses.get(face) === 1);
        if (!unambiguous.length) continue;
        const baseName = 'F' + featureId + ':side:' + entityId;
        if (unambiguous.length !== 1) {
          names.diagnostics.push({
            severity: 'error',
            code: TOPOLOGY_NAMING_ERROR_CODES.ambiguousSuffix,
            reason: 'multiple-exact-candidates-without-provenance',
            topologyKind: 'face',
            persistentBaseName: baseName,
            candidateCount: unambiguous.length,
          });
          continue;
        }
        names.push({ name: baseName, face: unambiguous[0].clone() });
        claimed.add(unambiguous[0]);
      }
      for (const {role,outputs} of splitCaps) {
        const identities=splitFaceNames('F'+featureId+':cap:'+role,outputs,names);
        if (identities && !outputs.some(face=>claimed.has(face))) {
          outputs.forEach((face,i)=>{names.push({name:identities[i],face:face.clone()});claimed.add(face);});
        }
      }
      attachSweepEndpointProvenance(solidShape, names, context);
      return names;
    } catch (error) {
      disposeTable(names);
      throw error;
    } finally {
      disposeWrappers(faces);
    }
  }


  function attachSweepEndpointProvenance(shape, faceTable, context) {
    const source = context.profileSource;
    if (!source?.sketchId || !Array.isArray(source.entities)) return;
    const points = new Map(source.entities.filter(entity => entity.kind === 'point').map(point => [point.id, point]));
    const parents = new Map([...points.keys()].map(id => [id, id]));
    const find = id => {
      if (!parents.has(id)) return null;
      let root = id;
      while (parents.get(root) !== root) root = parents.get(root);
      return root;
    };
    for (const constraint of source.constraints || []) {
      if (constraint.kind !== 'coincident') continue;
      const left = find(constraint.a), right = find(constraint.b);
      if (left !== null && right !== null && left !== right) parents.set(left, right);
    }
    const groups = new Map();
    for (const [id, point] of points) {
      const root = find(id);
      if (!groups.has(root)) groups.set(root, { points: [], sides: new Set() });
      groups.get(root).points.push(point);
    }
    const faceByName = new Map(faceTable.map(entry => [entry.name, entry.face]));
    for (const entity of source.entities) {
      if (entity.construction || !['line', 'arc'].includes(entity.kind)) continue;
      const side = 'F' + context.featureId + ':side:' + entity.id;
      if (!faceByName.has(side)) continue;
      for (const pointId of [entity.a, entity.b]) groups.get(find(pointId))?.sides.add(side);
    }
    const byPair = new Map();
    for (const group of groups.values()) {
      if (group.sides.size !== 2) continue;
      const pair = [...group.sides].sort();
      const key = 'E(' + pair.join('|') + ')';
      const orderedPoints = group.points.sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
      const at = orderedPoints[0].at;
      if (!orderedPoints.every(point => Math.hypot(point.at[0] - at[0], point.at[1] - at[1]) <= POSITION_TOLERANCE)) continue;
      const origin = context.toWorld(at);
      const endpoints = context.capOffsets.map(offset => origin.map((value, axis) => value + context.sweepDirection[axis] * offset));
      const name = key + ':point:' + encodeURIComponent(source.sketchId) + '/'
        + orderedPoints.map(point => encodeURIComponent(point.id)).join('+');
      if (!byPair.has(key)) byPair.set(key, { pair, sources: [] });
      byPair.get(key).sources.push({ name, endpoints });
    }
    if (![...byPair.values()].some(group => group.sources.length > 1)) return;

    let table = null;
    let allEdges = [];
    try {
      table = deriveEdgeTable(shape, faceTable);
      for (const diagnostic of table.diagnostics) {
        const group = byPair.get(diagnostic.persistentBaseName);
        if (diagnostic.code !== TOPOLOGY_NAMING_ERROR_CODES.ambiguousSuffix || !group
            || group.sources.length !== diagnostic.candidateCount) return;
        const left = exactEdges(faceByName.get(group.pair[0]));
        let right = [];
        try {
          right = exactEdges(faceByName.get(group.pair[1]));
          const candidates = left.filter(edge => right.some(other => edge.wrapped.IsSame(other.wrapped)));
          if (candidates.length !== group.sources.length) return;
          const claimed = new Set();
          for (const edge of candidates) {
            if (edge.geomType !== 'LINE') return;
            const vertices = exactVertices(edge);
            let matches;
            try {
              if (vertices.length !== 2) return;
              const actual = vertices.map(vertex => vertex.asTuple());
              const near = (point, expected) => norm(sub(point, expected)) <= POSITION_TOLERANCE;
              matches = group.sources.filter(source =>
                (near(actual[0], source.endpoints[0]) && near(actual[1], source.endpoints[1]))
                || (near(actual[0], source.endpoints[1]) && near(actual[1], source.endpoints[0])));
            } finally { disposeWrappers(vertices); }
            if (matches.length !== 1 || claimed.has(matches[0])) return;
            claimed.add(matches[0]);
            table.push({ name: matches[0].name, edge: edge.clone() });
          }
          if (claimed.size !== group.sources.length) return;
        } finally { disposeWrappers(left); disposeWrappers(right); }
      }
      allEdges = exactEdges(shape);
      if (table.length !== allEdges.length) return;
      table.diagnostics = [];
      faceTable.explicitEdgeTable = table;
      table = null;
    } finally {
      disposeWrappers(allEdges);
      if (table) disposeWrappers(table.map(entry => entry.edge));
    }
  }

  function deriveEdgeTable(shape, faceTable) {
    const table = [];
    table.diagnostics = [];
    if (!faceTable?.length) return table;
    const faces = exactFaces(shape);
    const edgeRegistry = [];
    const edgeBuckets = new Map();
    let returned = false;
    try {
      for (const face of faces) {
        const faceName = exactEntryName(face, faceTable, 'face', 'face');
        const faceEdges = exactEdges(face);
        try {
          for (const edge of faceEdges) {
            const key = edge.wrapped.HashCode(2147483647);
            const bucket = edgeBuckets.get(key) || [];
            let entry = bucket.find((candidate) => candidate.edge.wrapped.IsSame(edge.wrapped));
            if (!entry) {
              entry = { edge: edge.clone(), faceNames: new Set() };
              edgeRegistry.push(entry);
              bucket.push(entry);
              edgeBuckets.set(key, bucket);
            }
            if (faceName) entry.faceNames.add(faceName);
          }
        } finally {
          disposeWrappers(faceEdges);
        }
      }
      const grouped = new Map();
      for (const entry of edgeRegistry) {
        if (entry.faceNames.size < 1 || entry.faceNames.size > 2) continue;
        const pair = [...entry.faceNames].sort();
        if (pair.length === 1) pair.push(pair[0]);
        const key = 'E(' + pair[0] + '|' + pair[1] + ')';
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push(entry);
      }
      for (const [key, entries] of grouped) {
        if (entries.length === 1) {
          table.push({ name: key, edge: entries[0].edge });
          entries[0].retained = true;
          continue;
        }
        const supports = [...entries[0].faceNames];
        if (supports.length === 1 && entries.length === 2 && faceTable.find(item => item.name === supports[0])?.face.geomType === 'SPHERE') {
          const roles = entries.map(entry => oc.BRep_Tool.Degenerated(entry.edge.wrapped) ? 'pole' : 'seam');
          if (new Set(roles).size === 2) {
            entries.forEach((entry, i) => {
              table.push({ name: key + ':' + roles[i], edge: entry.edge });
              entry.retained = true;
            });
            continue;
          }
        }
        const splitSeam = supports.length === 1 && faceTable.some(item => item.name === supports[0]
          && ['REVOLUTION_SURFACE', 'CYLINDRE', 'CYLINDER', 'CONE', 'TORUS'].includes(item.face.geomType));
        if ((supports.length === 2 || splitSeam) && supports.every(name => faceTable.some(entry => entry.name === name))) {
          const suffixes = [];
          for (const entry of entries) {
            const endpoints=exactVertices(entry.edge);
            try {
              if (endpoints.length!==2) break;
              const neighbours=endpoints.map(vertex=>{
                const adjacent=new Set();
                for (const other of edgeRegistry) {
                  if (other===entry) continue;
                  const points=exactVertices(other.edge);
                  try {
                    if (points.some(point=>point.wrapped.IsSame(vertex.wrapped))) {
                      for (const name of other.faceNames) if (!entry.faceNames.has(name)) adjacent.add(name);
                    }
                  } finally {disposeWrappers(points);}
                }
                return [...adjacent].sort();
              });
              if (neighbours.every(names=>!names.length)) break;
              suffixes.push(studioSha256TextHex(JSON.stringify(neighbours.map(names=>JSON.stringify(names)).sort())));
            } finally {disposeWrappers(endpoints);}
          }
          if (suffixes.length===entries.length && new Set(suffixes).size===entries.length) {
            entries.forEach((entry,i)=>{table.push({name:key+':ends:'+suffixes[i],edge:entry.edge});entry.retained=true;});
            continue;
          }
        }
        table.diagnostics.push({
          severity: 'error',
          code: TOPOLOGY_NAMING_ERROR_CODES.ambiguousSuffix,
          reason: 'multiple-exact-candidates-without-provenance',
          topologyKind: 'edge',
          persistentBaseName: key,
          candidateCount: entries.length,
          message: 'Ambiguous shared edges ' + key + ' · ' + entries.map(e=>e.edge.geomType).join(', ')
            + ' · ' + supports.map(name=>faceTable.find(entry=>entry.name===name)?.face.geomType).join(', '),
        });
      }
      table.diagnostics.sort((left, right) =>
        String(left.persistentBaseName).localeCompare(String(right.persistentBaseName)));
      returned = true;
      return table;
    } finally {
      disposeWrappers(faces);
      for (const entry of edgeRegistry) if (!returned || !entry.retained) safeDelete(entry.edge);
    }
  }

  function derivedVertexTable(edgeTable) {
    const records = [];
    try {
      for (const entry of edgeTable || []) {
        records.push({ entry, endpoints: exactVertices(entry.edge) });
      }
      const naming = derivePersistentVertexNames({
        edges: records,
        getEdgeName: (record) => record.entry.name,
        getEdgeEndpoints: (record) => record.endpoints.length === 1
          ? [record.endpoints[0], record.endpoints[0]]
          : record.endpoints.length === 2
            ? record.endpoints
            : [],
        isSameEdge: (left, right) => left.entry.edge.wrapped.IsSame(right.entry.edge.wrapped),
        isSameVertex: (left, right) => left.wrapped.IsSame(right.wrapped),
      });
      const table = naming.vertexTable.map((entry) => ({
        name: entry.name,
        vertex: entry.vertex.clone(),
      }));
      table.diagnostics = [...naming.diagnostics];
      table.counts = { ...naming.counts };
      return table;
    } finally {
      for (const record of records) disposeWrappers(record.endpoints);
    }
  }

  function mergeExplicitOverlay(shape, sourceTable, deriveTable, kind) {
    const wrapperKey = kind === 'edge' ? 'edge' : 'vertex';
    const { table: explicit, complete } = validatedExplicitTable(shape, sourceTable, kind);
    let derivedTable = [];
    try {
      if (complete) return explicit;
      derivedTable = deriveTable();
      const names = new Set(explicit.map((entry) => entry.name));
      const keptDerived = [];
      const shadowedDerived = [];
      for (const entry of derivedTable) {
        const claimed = explicit.filter((candidate) =>
          candidate[wrapperKey].wrapped.IsSame(entry[wrapperKey].wrapped));
        if (claimed.length > 1) {
          throw new TopologyNamingError(
            TOPOLOGY_NAMING_ERROR_CODES.ambiguousIdentity,
            'Several explicit persistent ' + kind + ' entries claim one derived exact subshape.',
            { reason: 'explicit-overlay-claim-ambiguous', topologyKind: kind, candidateCount: claimed.length },
          );
        }
        if (claimed.length === 1) {
          shadowedDerived.push(entry);
          continue;
        }
        if (names.has(entry.name)) {
          throw new TopologyNamingError(
            TOPOLOGY_NAMING_ERROR_CODES.ambiguousIdentity,
            'An explicit persistent ' + kind + ' name collides with derived result provenance.',
            { reason: 'explicit-derived-name-collision', topologyKind: kind, persistentName: entry.name },
          );
        }
        names.add(entry.name);
        keptDerived.push(entry);
      }
      const merged = [...explicit, ...keptDerived];
      merged.diagnostics = [
        ...(sourceTable?.diagnostics || []),
        ...(derivedTable?.diagnostics || []),
      ];
      if (derivedTable?.counts) merged.counts = { ...derivedTable.counts, namedVertexCount: merged.length };
      for (const entry of shadowedDerived) safeDelete(entry[wrapperKey]);
      return merged;
    } catch (error) {
      for (const entry of explicit) safeDelete(entry[wrapperKey]);
      for (const entry of derivedTable) safeDelete(entry[wrapperKey]);
      throw error;
    }
  }

  function edgeTableWithExplicitOverlay(shape, faceTable) {
    if (!faceTable || !Object.prototype.hasOwnProperty.call(faceTable, 'explicitEdgeTable')) return deriveEdgeTable(shape, faceTable);
    return mergeExplicitOverlay(shape, faceTable.explicitEdgeTable, () => deriveEdgeTable(shape, faceTable), 'edge');
  }

  function vertexTableWithExplicitOverlay(shape, faceTable, edgeTable) {
    if (!faceTable || !Object.prototype.hasOwnProperty.call(faceTable, 'explicitVertexTable')) return [];
    return mergeExplicitOverlay(shape, faceTable.explicitVertexTable, () => derivedVertexTable(edgeTable), 'vertex');
  }

  function nameLookups(shape, faceTable) {
    const edgeTable = edgeTableWithExplicitOverlay(shape, faceTable);
    let edgeCandidates = [];
    let faceCandidates = [];
    try {
      edgeCandidates = exactEdges(shape);
      faceCandidates = exactFaces(shape);
      const resolveEdges = exactIndex(edgeTable, (entry) => entry.edge.wrapped);
      const resolveFaces = exactIndex(faceTable || [], (entry) => entry.face.wrapped);
      return {
        edgeTable,
        edgeCandidates,
        faceCandidates,
        diagnostics: edgeTable.diagnostics || [],
        getEdgeName: (candidate) => exactEntryName(candidate, edgeTable, 'edge', 'edge', resolveEdges),
        getFaceName: (candidate) => exactEntryName(candidate, faceTable, 'face', 'face', resolveFaces),
        dispose() {
          disposeWrappers(edgeTable.map((entry) => entry.edge));
          disposeWrappers(edgeCandidates);
          disposeWrappers(faceCandidates);
        },
      };
    } catch (error) {
      disposeWrappers(edgeTable.map((entry) => entry.edge));
      disposeWrappers(edgeCandidates);
      disposeWrappers(faceCandidates);
      throw error;
    }
  }


  function filletChamferWithNames(kind, shape, picks, faceTable, featureId) {
    let builder = null;
    let resultShape = null;
    let rawResult = null;
    try {
      builder = kind === 'fillet'
        ? new oc.BRepFilletAPI_MakeFillet(shape.wrapped, oc.ChFi3d_FilletShape.ChFi3d_Rational)
        : new oc.BRepFilletAPI_MakeChamfer(shape.wrapped);
      for (const pick of picks) {
        if (Array.isArray(pick.radii)) builder.Add_3(pick.radii[0], pick.radii[1], pick.edge.wrapped);
        else builder.Add_2(pick.radii, pick.edge.wrapped);
      }
      rawResult = builder.Shape();
      resultShape = rc.cast(rawResult);
      if (!resultShape) throw new Error('Could not ' + kind + ' as a 3d shape');
      const history = historyOf(builder, true);
      const names = propagateTables(history, [faceTable], resultShape);
      try {
        attachExplicitTopology(names, history, [faceTable], resultShape);
        const claimedBlends = [];
        for (const pick of picks) {
          if (!pick.edgeName) continue;
          const drained = history.generated(pick.edge.wrapped);
          let wrappedList = [];
          let adopted = false;
          try {
            const generated = drained
              .filter((output) => !claimedBlends.some((candidate) => candidate.IsSame(output))
                && !names.some((entry) => entry.face.wrapped.IsSame(output)));
            wrappedList = generated.map((output) => rc.cast(output));
            const baseName = 'F' + featureId + ':blend:' + pick.edgeName;
            if (wrappedList.length > 1) {
              if (!names.diagnostics) names.diagnostics = [];
              names.diagnostics.push({
                severity: 'error',
                code: TOPOLOGY_NAMING_ERROR_CODES.ambiguousSuffix,
                reason: 'multiple-exact-candidates-without-provenance',
                topologyKind: 'face',
                persistentBaseName: baseName,
                candidateCount: wrappedList.length,
              });
            } else if (wrappedList.length === 1) {
              names.push({ name: baseName, face: wrappedList[0] });
              claimedBlends.push(wrappedList[0].wrapped);
              adopted = true;
            }
          } finally {
            for (const output of drained) safeDelete(output);
            if (!adopted) disposeWrappers(wrappedList);
          }
        }
      } catch (error) {
        disposeTable(names);
        throw error;
      }
      return { shape: resultShape, names };
    } catch (error) {
      safeDelete(resultShape);
      throw error;
    } finally {
      safeDelete(rawResult);
      safeDelete(builder);
    }
  }


  function serializationNames(shape, faceTable) {
    const edgeTable = edgeTableWithExplicitOverlay(shape, faceTable);
    let vertexTable = [];
    try {
      vertexTable = vertexTableWithExplicitOverlay(shape, faceTable, edgeTable);
      const resolveFaces = exactIndex(faceTable || [], (entry) => entry.face.wrapped);
      const resolveEdges = exactIndex(edgeTable, (entry) => entry.edge.wrapped);
      const resolveVertices = exactIndex(vertexTable, (entry) => entry.vertex.wrapped);
      return {
        edgeTable,
        vertexTable,
        diagnostics: [
          ...(faceTable?.diagnostics || []),
          ...(edgeTable.diagnostics || []),
          ...(vertexTable.diagnostics || []),
        ],
        getFaceName: (candidate) => exactEntryName(candidate, faceTable, 'face', 'face', resolveFaces),
        getEdgeName: (candidate) => exactEntryName(candidate, edgeTable, 'edge', 'edge', resolveEdges),
        getVertexName: (candidate) => exactEntryName(candidate, vertexTable, 'vertex', 'vertex', resolveVertices),
        dispose() {
          disposeWrappers(edgeTable.map((entry) => entry.edge));
          disposeWrappers(vertexTable.map((entry) => entry.vertex));
        },
      };
    } catch (error) {
      disposeWrappers(edgeTable.map((entry) => entry.edge));
      disposeWrappers(vertexTable.map((entry) => entry.vertex));
      throw error;
    }
  }

  return {
    disposeTable,
    propagateTables,
    propagateExplicitTopology,
    prefixTable,
    transformWithNames,
    draftWithNames,
    shellWithNames,
    booleanWithNames,
    creationNamesForSweep,
    exactFaces,
    exactEdges,
    exactVertices,
    disposeWrappers,
    deriveEdgeTable,
    nameLookups,
    filletChamferWithNames,
    serializationNames,
  };
}
