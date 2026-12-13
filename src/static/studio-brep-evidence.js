export const STUDIO_BREP_EVIDENCE_VERSION = 1;

const TOPOLOGY_KINDS = Object.freeze([
  'TopAbs_COMPOUND',
  'TopAbs_COMPSOLID',
  'TopAbs_SOLID',
  'TopAbs_SHELL',
  'TopAbs_FACE',
  'TopAbs_WIRE',
  'TopAbs_EDGE',
  'TopAbs_VERTEX',
]);

function resetTransientFlags(topology) {
  topology.Free_2(false);
  topology.Modified_2(false);
  topology.Checked_2(false);
}

function normalizeDetachedShape(oc, wrapped) {
  oc.BRepTools.Clean(wrapped, true);
  resetTransientFlags(wrapped);
  for (const kind of TOPOLOGY_KINDS) {
    const explorer = new oc.TopExp_Explorer_2(
      wrapped,
      oc.TopAbs_ShapeEnum[kind],
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE,
    );
    try {
      while (explorer.More()) {
        const current = explorer.Current();
        try { resetTransientFlags(current); }
        finally { current.delete(); }
        explorer.Next();
      }
    } finally {
      explorer.delete();
    }
  }
}

export function canonicalStudioBrepEvidence(rc, shape) {
  if (!rc?.deserializeShape || !rc?.getOC || !shape?.serialize) {
    throw new TypeError('Canonical BREP evidence requires an initialized replicad shape.');
  }
  const detached = rc.deserializeShape(shape.serialize());
  try {
    normalizeDetachedShape(rc.getOC(), detached.wrapped);
    return detached.serialize();
  } finally {
    detached.delete();
  }
}
