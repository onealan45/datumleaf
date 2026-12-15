import { STANDARD_PART_FAMILIES, getStandardPartCatalogSelection, importCanonicalStandardPartFamily } from './studio-standard-parts.js';

const label = (zh, en) => document.documentElement.lang === 'en' ? en : zh;

export function renderFastenerSelection(node, familyId, selectField, overrides = {}) {
  const family = STANDARD_PART_FAMILIES.find(entry => entry.id === familyId);
  const choices = family.rows.map(row => ({ id: row.designation, name: row.partNumber }));
  const matched = family.rows.find(row => Object.entries(family.parameterOverrides(row)).every(([k, v]) => Number(overrides[k]) === v));
  node.innerHTML = selectField(label('標準件規格', 'Fastener size'), 'catalogSize', choices, matched?.designation, true);
  const description = document.createElement('p');
  description.className = 'is-wide';
  const size = node.querySelector('[name="catalogSize"]');
  const render = () => {
    const dimensions = getStandardPartCatalogSelection(familyId, size.value).parameterOverrides;
    description.textContent = family.source.standard + ' · ' + family.source.edition + ' · '
      + label('名目包絡，未指定材質。', 'Nominal envelope, material unspecified. ')
      + Object.entries(dimensions).map(([key, value]) => key + ' ' + value + ' mm').join(' · ');
  };
  node.append(description);
  size.onchange = render;
  render();
}

export function insertFastenerDefinition(project, familyId, size) {
  const selected = getStandardPartCatalogSelection(familyId, size);
  const { partDefinition } = importCanonicalStandardPartFamily(project, familyId);
  return { definition: { kind: 'part', partId: partDefinition.id }, parameterOverrides: selected.parameterOverrides };
}
