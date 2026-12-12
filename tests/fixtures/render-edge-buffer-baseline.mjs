// Regression oracle extracted from the actual pre-change studio.js.
// Source commit711b5877d894f59ff98d76ac99e4d6cfa6345522; SHA-256 1c5e0a5ab620a5633bc4fda06b3f5c7f26b84a5d422df0a75f3fa4857f5515da.
// Only the enclosing bucket loop is replaced with a callable function.
export function baselineEdgeTemplate(THREE, edges = []) {
    const positions = [];
    const entries = [];
    for (const edge of edges) {
      const points = edge.points || [];
      const start = positions.length / 3;
      for (let offset = 0; offset + 5 < points.length; offset += 3) {
        positions.push(
          points[offset], points[offset + 1], points[offset + 2],
          points[offset + 3], points[offset + 4], points[offset + 5],
        );
      }
      const count = positions.length / 3 - start;
      if (count) entries.push({ start, count, sig: edge.sig, name: edge.name || null });
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    return { geometry, entries };
  }

export function baselineMergedEdgeGeometry(THREE, lines, edgeSignatureKey = signature => JSON.stringify(signature || null)) {
      const positions = [];
      const colors = [];
      const color = new THREE.Color();
      for (const line of lines) {
        const source = line.geometry.getAttribute('position');
        const matrix = line.matrix.elements;
        const selected = line.userData.pickedSignatures || new Set();
        for (const entry of line.userData.edgeEntries || []) {
          color.set(selected.has(edgeSignatureKey(entry.sig)) ? 0xe67e22 : line.userData.baseColor || 0x30475c);
          for (let index = entry.start; index < entry.start + entry.count; index++) {
            const x = source.getX(index); const y = source.getY(index); const z = source.getZ(index);
            positions.push(
              matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
              matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13],
              matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14],
            );
            colors.push(color.r, color.g, color.b);
          }
        }
      }
      if (!positions.length) return null;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      return geometry;
}
