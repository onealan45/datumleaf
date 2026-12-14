import { EQUIPMENT_SERIES, createEquipmentProject } from './formcad-equipment.js';
import { STANDARD_PART_FAMILIES, getStandardPartCatalogSelection, importCanonicalStandardPartFamily } from './studio-standard-parts.js';

const label = (zh, en) => document.documentElement.lang === 'en' ? en : zh;

export function addFastenerOptions(group) {
  const names = ['六角頭螺栓', '六角螺帽', '平墊圈'];
  for (const [i, family] of STANDARD_PART_FAMILIES.entries()) {
    const name = label(names[i] + ' · ' + family.source.standard, family.name);
    const option = new Option(name, 'catalog:' + family.id);
    option.dataset.partName = name;
    group.append(option);
  }
}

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

export function equipmentSelection(form) {
  const read = name => form.elements.namedItem(name)?.value.trim() || '';
  return { series: read('catalogSeries'), model: read('catalogModel'), source: read('catalogSource'),
    version: read('catalogVersion'), mounting: read('catalogMount'), partNumber: read('equipmentNumber') };
}

export function renderEquipmentSeries(node, familyId, part, number, { field, selectField }) {
  const choices = EQUIPMENT_SERIES[familyId] || [];
  const refs = (part || createEquipmentProject(familyId).partDefinitions[0]).referenceGeometry;
  const current = part?.extensions.formcadEquipment.selection;
  const prompt = part ? label('僅修改本實例參數', 'Edit this occurrence only') : label('自訂尺寸', 'Custom dimensions');
  const options = [{ id: '', name: prompt }, ...choices];
  const caption = part ? label('更換共用定義規格，影響所有引用', 'Resize shared definition for all instances') : label('通用系列', 'Generic series');
  const details = document.createElement('details');
  const preferred = ['seat-face', 'mount-first', 'axis-z'].find(name => refs.some(ref => ref.name === name));
  details.className = 'is-wide';
  details.innerHTML = '<summary>' + label('安裝參照與原廠資料', 'Mounting datum and supplier data') + '</summary>' +
    selectField(label('安裝參照', 'Mounting datum'), 'catalogMount', refs.map(ref => ({ id: ref.name, name: ref.name })), current?.mounting || preferred, true) +
    field(label('原廠型號', 'Manufacturer model'), 'catalogModel', '') +
    field(label('來源文件或網址', 'Source document or URL'), 'catalogSource', '') +
    field(label('來源版本', 'Source revision'), 'catalogVersion', '') +
    '<p>' + label('未提供資料時維持通用件。輸入的型號與文件由使用者提供，幾何仍須核對。', 'Leave blank for generic geometry. User-supplied model and source require verification.') + '</p>';
  node.prepend(details);
  if (part) node.insertAdjacentHTML('afterbegin', field(label('新料號 PN', 'New PN'), 'equipmentNumber', number, { wide: true }));
  const pn = node.querySelector('[name="equipmentNumber"]');
  if (!choices.length) return;
  node.insertAdjacentHTML('afterbegin', selectField(caption, 'catalogSeries', options, '', true));
  const picker = node.querySelector('[name="catalogSeries"]');
  const overrides = node.querySelector('[name="parameterOverrides"]');
  const explanation = overrides?.parentElement.nextElementSibling;
  const change = () => {
    const spec = choices.find(row => row.id === picker.value);
    if (part) {
      details.hidden = !spec;
      pn.parentElement.hidden = !spec;
      overrides.parentElement.hidden = !!spec;
      overrides.disabled = !!spec;
      if (explanation) explanation.hidden = !!spec;
      pn.value = spec ? number + '-' + spec.id : number;
    } else if (spec) {
      pn.value = number + '-' + spec.id;
      for (const [key, value] of Object.entries(spec.values)) node.querySelector('[name="equipment-' + key + '"]').value = value;
    }
  };
  picker.onchange = change;
  if (part) change();
  else for (const input of node.querySelectorAll('input[name^="equipment-"]')) input.addEventListener('input', () => {
    const spec = choices.find(row => row.id === picker.value);
    if (spec && Object.hasOwn(spec.values, input.name.slice('equipment-'.length))) {
      picker.value = '';
      if (pn.value === number + '-' + spec.id) pn.value = number;
    }
  });
}
