import { canonicalStudioV5Project } from '../../src/static/studio-v5-runtime-document.js';
import { studioV5TranslationMatrix } from '../../src/static/studio-v5-assembly.js';

export const SUBASSEMBLY_IDS = Object.freeze({ root: 'assembly-nested-root', middle: 'assembly-nested-middle',
  leaf: 'assembly-two-blocks', left: 'occurrence-module-left', right: 'occurrence-module-right',
  inner: 'occurrence-inner-module', spare: 'occurrence-inspection-spare' });

export function createSubassemblyEditProject(source) {
  const project = structuredClone(source), ids = SUBASSEMBLY_IDS;
  project.projectId = 'nested-subassembly-ui'; project.name = 'Shared nested subassembly acceptance';
  const leaf = project.assemblyDefinitions.find(assembly => assembly.id === ids.leaf);
  const component = (id, definition, translation, name) => ({ id, name, definition,
    baseTransform: studioV5TranslationMatrix(translation), fixed: true, suppressed: false, visible: true });
  leaf.occurrences.push(component(ids.spare, { kind: 'part', partId: 'part-moving-block' }, [40, 0, 0], 'Inspection spare'));
  for (const part of project.partDefinitions) part.metadata = { ...part.metadata,
    partNumber: part.id === 'part-base-block' ? 'BASE-20' : 'MOV-12' };
  const assembly = (id, name, occurrences) => ({ id, name, parameters: [], occurrences, mates: [],
    occurrencePatterns: [], explodedViews: [], sectionViews: [] });
  project.assemblyDefinitions.push(assembly(ids.middle, 'Shared middle module', [
    component(ids.inner, { kind: 'assembly', assemblyId: ids.leaf }, [0, 0, 0], 'Nested constrained module'),
  ]), assembly(ids.root, 'Two linked modules', [
    component(ids.left, { kind: 'assembly', assemblyId: ids.middle }, [0, 0, 0], 'Left module'),
    component(ids.right, { kind: 'assembly', assemblyId: ids.middle }, [0, 100, 0], 'Right module'),
  ]));
  project.rootDocument = { kind: 'assembly', assemblyId: ids.root };
  return canonicalStudioV5Project(project);
}

export function subassemblyOracle(replaced = false, root = true) {
  const count = root ? 2 : 1;
  return { bodyCount: 3 * count, spareVolume: replaced ? 1600 : 1344,
    totalVolume: (1600 + 1344 + (replaced ? 1600 : 1344)) * count,
    bom: [{ partNumber: 'BASE-20', quantity: (replaced ? 2 : 1) * count },
      { partNumber: 'MOV-12', quantity: (replaced ? 1 : 2) * count }] };
}
