import { createStandardPartProject } from '../../src/static/studio-standard-parts.js';
import { prepareStudioV5Project } from '../../src/static/studio-project-v5.js';
import { studioV5TranslationMatrix } from '../../src/static/studio-v5-assembly.js';

export function createBomProject() {
  const project = createStandardPartProject('iso4017-hex-screw', { projectId: 'datumleaf-bom-t13', name: '雙模組螺絲 BOM 驗收' });
  const screw = project.partDefinitions[0];
  screw.metadata = { ...screw.metadata, partNumber: 'SCREW-M6-20', material: 'Steel', manufacturerModel: 'Generic M6', classification: 'Fastener', properties: { finish: 'Zn' } };
  const nutProject = createStandardPartProject('iso4032-hex-nut');
  const nut = nutProject.partDefinitions[0];
  nut.metadata = { ...nut.metadata, partNumber: 'NUT-M6' };
  project.partDefinitions.push(nut);
  for (const material of nutProject.materials) if (!project.materials.some((entry) => entry.id === material.id)) project.materials.push(material);
  const occurrence = (id, name, definition, position) => ({ id, name, definition, baseTransform: studioV5TranslationMatrix(position), fixed: true, visible: true, suppressed: false });
  const module = {
    id: 'bom-module', name: '四螺絲模組', parameters: [],
    occurrences: [[0, 0], [25, 0], [0, 25], [25, 25]].map(([x, y], index) => occurrence('bom-screw-' + (index + 1), '螺絲 ' + (index + 1), { kind: 'part', partId: screw.id }, [x, y, 0])),
    mates: [{ id: 'bom-fixed-mate', name: '固定第一顆螺絲', kind: 'fixed', occurrenceIds: ['bom-screw-1'], references: [], parameters: {}, suppressed: false }],
    occurrencePatterns: [], explodedViews: [], sectionViews: [], metadata: { partNumber: 'MODULE-4', revision: 'A' },
  };
  const assembly = {
    id: 'bom-root', name: project.name, parameters: [],
    occurrences: [occurrence('bom-module-left', '左模組', { kind: 'assembly', assemblyId: module.id }, [0, 0, 0]), occurrence('bom-module-right', '右模組', { kind: 'assembly', assemblyId: module.id }, [100, 0, 0])],
    mates: [], occurrencePatterns: [], explodedViews: [], sectionViews: [], metadata: { partNumber: 'MACHINE-2' },
  };
  project.rootDocument = { kind: 'assembly', assemblyId: assembly.id };
  project.assemblyDefinitions = [assembly, module];
  return prepareStudioV5Project(project);
}
