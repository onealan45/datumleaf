import { createStudioV5PartProject, prepareStudioV5Project } from './studio-project-v5.js';
import { parseStudioExpression } from './studio-expression.js';
import { studioAdvancedMateExtension } from './studio-advanced-mates.js';
import { studioV5MultiplyMatrices, studioV5RotationMatrix, studioV5TranslationMatrix } from './studio-v5-assembly.js';
import { createStandardPartProject, getStandardPartCatalogSelection, STANDARD_PART_FAMILIES } from './studio-standard-parts.js';

export const FORMCAD_EQUIPMENT_SOURCE = Object.freeze({
  kind: 'locally-authored-generic-geometry',
  title: 'FormCAD 通用設備元件',
  version: 1,
  vendor: null,
  certificationStatus: 'not-certified',
  manufacturingStatus: 'reference-envelope-requires-detail-design',
});

export const EQUIPMENT_SERIES = {
  ...Object.fromEntries(STANDARD_PART_FAMILIES.map(family => ['generic-' + family.id, family.rows.map(row => ({
    id: row.designation, name: row.partNumber + ' · 名目尺寸', values: family.parameterOverrides(row),
  }))])),
  'linear-rail': [
    { id: 'LR15', name: 'LR15 · 15 × 11 · P40', values: { width: 15, height: 11, hole_pitch: 40, hole_dia: 4.5, counterbore_dia: 8, counterbore_depth: 4 } },
    { id: 'LR20', name: 'LR20 · 20 × 15 · P60', values: { width: 20, height: 15, hole_pitch: 60, hole_dia: 5.5, counterbore_dia: 9.5, counterbore_depth: 5 } },
    { id: 'LR25', name: 'LR25 · 25 × 20 · P80', values: { width: 25, height: 20, hole_pitch: 80, hole_dia: 7, counterbore_dia: 12, counterbore_depth: 7 } },
  ],
  'pneumatic-cylinder': [
    { id: 'C25', name: 'C25 · Ø25 × 50', values: { bore_dia: 25, length: 90, stroke: 50, rod_dia: 10, extension: 25 } },
    { id: 'C32', name: 'C32 · Ø32 × 100', values: { bore_dia: 32, length: 120, stroke: 100, rod_dia: 12, extension: 50 } },
    { id: 'C50', name: 'C50 · Ø50 × 160', values: { bore_dia: 50, length: 190, stroke: 160, rod_dia: 20, extension: 80 } },
  ],
  bearing: [
    { id: 'B08', name: 'B08 · Ø8 × Ø22 × 7', values: { bore_dia: 8, outer_dia: 22, width: 7 } },
    { id: 'B12', name: 'B12 · Ø12 × Ø32 × 10', values: { bore_dia: 12, outer_dia: 32, width: 10 } },
    { id: 'B20', name: 'B20 · Ø20 × Ø47 × 14', values: { bore_dia: 20, outer_dia: 47, width: 14 } },
  ],
};

const material = (slug, name, densityKgM3, baseColor, metallic = 0.72) => ({
  id: 'material-formcad-' + slug, name, densityKgM3,
  description: '通用名目材料；請依實際採購牌號確認密度與工程性質。',
  source: 'FormCAD generic nominal assignment',
  appearanceId: 'appearance-formcad-' + slug,
  extensions: { studioAppearance: { baseColor, metallic, roughness: 0.36, opacity: 1, edgeColor: '#263746' } },
});

export const FORMCAD_EQUIPMENT_MATERIALS = Object.freeze([
  material('aluminum', '通用鋁材', 2700, '#a5b5c4'),
  material('steel', '通用鋼材', 7850, '#657586'),
  material('stainless', '通用不鏽鋼', 8000, '#aab8c3'),
  material('motor', '馬達外殼用通用鋁材', 2700, '#465c76'),
  material('sensor', '感測器外殼用通用鋼材', 7850, '#c18b44'),
]);

const rect = (x, y, w, h) => ({ kind: 'rect', x, y, w, h });
const circle = (x, y, r) => ({ kind: 'circle', x, y, r });
const hexagon = (width) => ({
  kind: 'poly',
  pts: Array.from({ length: 6 }, (_, index) => [
    '(' + width + ')/sqrt(3)*' + Math.cos(index * Math.PI / 3),
    '(' + width + ')/sqrt(3)*' + Math.sin(index * Math.PI / 3),
  ]),
});
const extrude = (name, shapes, h, z = 0, extra = {}) => ({ name, type: 'extrude', sketch: { shapes, z }, h, through: false, ...extra });
const cut = (name, shapes, h, z = 0, through = true, extra = {}) => ({ name, type: 'cut', sketch: { shapes, z }, h, through, ...extra });
const idForDatum = (partId, role) => partId + ':datum:' + role;

function tSlotProfile() {
  const side = [
    ['-width/2', 'width/2'], ['-slot_width/2', 'width/2'],
    ['-slot_width/2', 'width/2-slot_depth+cavity_depth'],
    ['-cavity_width/2', 'width/2-slot_depth+cavity_depth'],
    ['-cavity_width/2', 'width/2-slot_depth'],
    ['cavity_width/2', 'width/2-slot_depth'],
    ['cavity_width/2', 'width/2-slot_depth+cavity_depth'],
    ['slot_width/2', 'width/2-slot_depth+cavity_depth'], ['slot_width/2', 'width/2'],
  ];
  return { kind: 'poly', pts: [
    ...side,
    ...side.map(([x, y]) => [y, '-(' + x + ')']),
    ...side.map(([x, y]) => ['-(' + x + ')', '-(' + y + ')']),
    ...side.map(([x, y]) => ['-(' + y + ')', x]),
  ] };
}

function railProfile() {
  const xz = [
    ['-width/2', 0], ['width/2', 0],
    ['width/2', 'height*0.65-groove_height'],
    ['width/2-groove_depth', 'height*0.65-groove_height'],
    ['width/2-groove_depth', 'height*0.65'], ['width/2', 'height*0.65'],
    ['width/2', 'height'], ['-width/2', 'height'],
    ['-width/2', 'height*0.65'], ['-width/2+groove_depth', 'height*0.65'],
    ['-width/2+groove_depth', 'height*0.65-groove_height'],
    ['-width/2', 'height*0.65-groove_height'],
  ];
  return { kind: 'poly', pts: xz.map(([x, z]) => [z, x]) };
}

function datum(partId, role, kind, origin, direction) {
  return {
    id: idForDatum(partId, role), name: role, kind, suppressed: false,
    definition: kind === 'axis'
      ? { origin, direction }
      : { origin, normal: direction, xDirection: Math.abs(direction[0]) === 1 ? [0, 1, 0] : [1, 0, 0] },
  };
}

function baseDatums(partId) {
  return [
    datum(partId, 'axis-x', 'axis', [0, 0, 0], [1, 0, 0]),
    datum(partId, 'axis-y', 'axis', [0, 0, 0], [0, 1, 0]),
    datum(partId, 'axis-z', 'axis', [0, 0, 0], [0, 0, 1]),
    datum(partId, 'plane-x', 'plane', [0, 0, 0], [1, 0, 0]),
    datum(partId, 'plane-y', 'plane', [0, 0, 0], [0, 1, 0]),
    datum(partId, 'plane-z', 'plane', [0, 0, 0], [0, 0, 1]),
  ];
}

function fail(message) {
  const error = new Error(message);
  error.code = 'FORMCAD_EQUIPMENT_PARAMETER_INVALID';
  throw error;
}

function valuesFor(parameters) {
  const result = {};
  const active = new Set();
  const value = (name) => {
    if (Object.hasOwn(result, name)) return result[name];
    if (!Object.hasOwn(parameters, name)) fail('未知參數：' + name);
    if (active.has(name)) fail('參數循環：' + name);
    active.add(name);
    const number = parseStudioExpression(parameters[name]).evaluate(value);
    active.delete(name);
    if (!Number.isFinite(number)) fail('參數必須是有限值：' + name);
    result[name] = number;
    return number;
  };
  Object.keys(parameters).forEach(value);
  return result;
}

const FAMILY_RECORDS = [
  {
    id: 'aluminum-extrusion', name: '40 系列 T 型槽鋁擠型', material: 'aluminum', preview: 'bracket',
    description: '四面 T 型槽、中央孔與可編輯長度的通用鋁擠型。',
    parameters: { width: 40, length: 500, slot_width: 8, slot_depth: 12, cavity_width: 14, cavity_depth: 5, bore_dia: 6.8 },
    limitations: ['截面為本機建立的通用幾何，非任何廠牌型錄；不含角部圓角、擠製公差與截面力學認證。'],
    check: (p) => {
      if (!(p.slot_width < p.cavity_width && p.cavity_depth < p.slot_depth && p.width > 2 * p.slot_depth + p.cavity_width && p.bore_dia / 2 < p.width / 2 - p.slot_depth)) fail('T 型槽、截面寬度與中央孔的尺寸互相重疊。');
    },
    features: () => [
      extrude('四面 T 型槽完整截面', [tSlotProfile()], 'length'),
      cut('中央通孔', [circle(0, 0, 'bore_dia/2')], 'length', 'length'),
    ],
    volume: (p) => (p.width ** 2 - 4 * (p.slot_width * p.slot_depth + (p.cavity_width - p.slot_width) * p.cavity_depth) - Math.PI * p.bore_dia ** 2 / 4) * p.length,
    edit: { length: 650 },
  },
  {
    id: 'linear-rail', name: '參數化線性滑軌', material: 'steel', preview: 'rail',
    description: '沿 Y 軸的通用滑軌，含兩側導槽、等距固定孔與沉孔。',
    parameters: { width: 20, length: 600, height: 15, hole_pitch: 60, end_margin: 20, hole_dia: 5.5, counterbore_dia: 9.5, counterbore_depth: 5, groove_depth: 1.5, groove_height: 3, hole_count: 'floor((length-2*end_margin)/hole_pitch)+1' },
    limitations: ['滾道為通用矩形導槽，不是廠商滾珠接觸面；負載、預壓、精度與滑塊介面須依選定型號重設。'],
    check: (p) => {
      if (!(Number.isInteger(p.hole_count) && p.hole_count >= 2 && p.hole_count <= 100 && p.counterbore_dia > p.hole_dia && p.counterbore_dia < p.width - 2 * p.groove_depth && p.counterbore_depth < p.height && p.groove_height < p.height * 0.65 && (p.hole_count - 1) * p.hole_pitch + p.counterbore_dia < p.length)) fail('滑軌孔數、孔距、沉孔或導槽尺寸無效。');
    },
    extraDatums: (partId) => [
      datum(partId, 'axis-y-top', 'axis', [0, 0, 'height'], [0, 1, 0]),
      datum(partId, 'plane-y-top', 'plane', [0, 0, 'height'], [0, 1, 0]),
      datum(partId, 'mount-first', 'axis', [0, '-(hole_count-1)*hole_pitch/2', 0], [0, 0, 1]),
      datum(partId, 'mount-last', 'axis', [0, '(hole_count-1)*hole_pitch/2', 0], [0, 0, 1]),
    ],
    features: () => [
      extrude('含兩側導槽的完整截面', [railProfile()], 'length', '-length/2', { plane: { kind: 'base', plane: 'ZX' }, extensions: { exactSketchEntities: true } }),
      cut('等距固定通孔', [circle(0, '-(hole_count-1)*hole_pitch/2', 'hole_dia/2')], 'height', 'height', true, { pattern: { kind: 'linear', n: 'hole_count', dx: 0, dy: 'hole_pitch' } }),
      cut('等距沉孔', [circle(0, '-(hole_count-1)*hole_pitch/2', 'counterbore_dia/2')], 'counterbore_depth', 'height', false, { pattern: { kind: 'linear', n: 'hole_count', dx: 0, dy: 'hole_pitch' } }),
    ],
    volume: (p) => p.width * p.length * p.height - 2 * p.groove_depth * p.groove_height * p.length - p.hole_count * Math.PI / 4 * (p.hole_dia ** 2 * p.height + (p.counterbore_dia ** 2 - p.hole_dia ** 2) * p.counterbore_depth),
    edit: { length: 660 },
  },
  {
    id: 'pneumatic-cylinder', name: '拉桿式氣缸包絡', material: 'aluminum', preview: 'spacer',
    description: '缸身、方形端蓋、拉桿及外露活塞桿，具有行程與伸出量參數。',
    parameters: { bore_dia: 32, wall: 4, length: 120, cap_thickness: 8, cap_width: 'bore_dia+2*wall+10', tie_dia: 4, rod_dia: 12, stroke: 100, extension: 50 },
    extraDatums: partId => [
      datum(partId, 'cap-face', 'plane', [0, 0, 'length'], [0, 0, 1]),
      datum(partId, 'rod-tip', 'plane', [0, 0, 'length+extension'], [0, 0, 1]),
      datum(partId, 'tie-axis', 'axis', ['cap_width/2-5', 'cap_width/2-5', 0], [0, 0, 1]),
    ],
    limitations: ['缸身為實心安裝包絡；不含氣室、活塞、密封件、氣口與動力學。伸出量改變外部幾何，不代表壓力或推力驗證。'],
    check: (p) => {
      if (!(p.extension >= 0 && p.extension <= p.stroke && p.cap_thickness * 2 < p.length && p.rod_dia < p.bore_dia && p.cap_width > p.bore_dia + 2 * p.wall && Math.SQRT2 * (p.cap_width / 2 - 5) - p.tie_dia / 2 > (p.bore_dia + 2 * p.wall) / 2 && p.tie_dia < 10)) fail('氣缸端蓋、拉桿、活塞桿或伸出量超出通用模型範圍。');
    },
    features: () => [
      extrude('缸身包絡', [circle(0, 0, '(bore_dia+2*wall)/2')], 'length'),
      extrude('後端蓋', [rect(0, 0, 'cap_width', 'cap_width')], 'cap_thickness'),
      extrude('前端蓋', [rect(0, 0, 'cap_width', 'cap_width')], 'cap_thickness', 'length-cap_thickness'),
      extrude('外露活塞桿', [circle(0, 0, 'rod_dia/2')], 'length+extension'),
      extrude('四支拉桿包絡', [-1, 1].flatMap((x) => [-1, 1].map((y) => circle(x + '*(cap_width/2-5)', y + '*(cap_width/2-5)', 'tie_dia/2'))), 'length'),
    ],
    volume: (p) => Math.PI / 4 * (p.bore_dia + 2 * p.wall) ** 2 * p.length + 2 * (p.cap_width ** 2 - Math.PI / 4 * (p.bore_dia + 2 * p.wall) ** 2) * p.cap_thickness + Math.PI * p.rod_dia ** 2 / 4 * p.extension + Math.PI * p.tie_dia ** 2 * (p.length - 2 * p.cap_thickness),
    edit: { extension: 75 },
  },
  {
    id: 'motor', name: '方形法蘭馬達包絡', material: 'motor', preview: 'motor',
    description: '可調外殼、止口、軸徑、出軸長度與四孔固定介面。',
    parameters: { width: 60, length: 80, pilot_dia: 38, pilot_height: 3, shaft_dia: 14, shaft_length: 25, mount_pitch: 47, hole_dia: 5.5, hole_depth: 12 },
    limitations: ['外殼為通用幾何；不含繞組、轉子、電氣接線、轉矩／熱分析與廠商安裝公差。'],
    check: (p) => {
      if (!(p.pilot_dia < p.width && p.shaft_dia < p.pilot_dia && p.hole_depth < p.length && p.mount_pitch + p.hole_dia < p.width && p.mount_pitch / Math.SQRT2 - p.hole_dia / 2 > p.pilot_dia / 2)) fail('馬達止口、出軸或安裝孔互相重疊。');
    },
    features: () => [
      extrude('方形外殼', [rect(0, 0, 'width', 'width')], 'length'),
      cut('四個固定盲孔', [circle('mount_pitch/2', 'mount_pitch/2', 'hole_dia/2')], 'hole_depth', 'length', false, { pattern: { kind: 'circular', n: 4, cx: 0, cy: 0 } }),
      extrude('定位止口', [circle(0, 0, 'pilot_dia/2')], 'pilot_height', 'length'),
      extrude('出軸包絡', [circle(0, 0, 'shaft_dia/2')], 'length+pilot_height+shaft_length'),
    ],
    volume: (p) => p.width ** 2 * p.length + Math.PI / 4 * p.pilot_dia ** 2 * p.pilot_height + Math.PI / 4 * p.shaft_dia ** 2 * p.shaft_length - Math.PI * p.hole_dia ** 2 * p.hole_depth,
    edit: { length: 90 },
  },
  {
    id: 'bearing', name: '軸承安裝包絡', material: 'steel', preview: 'ring',
    description: '以內徑、外徑與寬度定義的通用軸承介面。',
    parameters: { outer_dia: 32, bore_dia: 12, width: 10 },
    extraDatums: partId => [
      datum(partId, 'bearing-center', 'plane', [0, 0, 'width/2'], [0, 0, 1]),
      datum(partId, 'bearing-end', 'plane', [0, 0, 'width'], [0, 0, 1]),
    ],
    limitations: ['環形包絡未建模滾珠、保持架、密封與滾道；不能據此計算額定負載或壽命。'],
    check: (p) => { if (!(p.outer_dia > p.bore_dia)) fail('軸承外徑必須大於內徑。'); },
    features: () => [extrude('外圈包絡', [circle(0, 0, 'outer_dia/2')], 'width'), cut('軸孔', [circle(0, 0, 'bore_dia/2')], 'width', 'width')],
    volume: (p) => Math.PI / 4 * (p.outer_dia ** 2 - p.bore_dia ** 2) * p.width,
    edit: { width: 12 },
  },
  {
    id: 'ballscrew', name: '滾珠螺桿與螺帽包絡', material: 'steel', preview: 'shaft',
    description: '螺桿長度、軸徑、螺帽位置與法蘭尺寸可調；導程保留為設計資料。',
    parameters: { shaft_dia: 16, length: 600, pitch: 5, nut_dia: 32, nut_length: 40, nut_position: 250, flange_dia: 42, flange_height: 6 },
    limitations: ['螺紋為光滑包絡，導程不生成螺旋滾道；不含回珠系統、端部加工、公差、背隙或負載驗證。'],
    check: (p) => { if (!(p.nut_dia > p.shaft_dia && p.flange_dia > p.nut_dia && p.flange_height < p.nut_length && p.nut_position > 0 && p.nut_position + p.nut_length < p.length)) fail('螺帽位置或法蘭超出螺桿範圍。'); },
    features: () => [
      extrude('螺帽包絡', [circle(0, 0, 'nut_dia/2')], 'nut_length', 'nut_position'),
      extrude('螺帽法蘭', [circle(0, 0, 'flange_dia/2')], 'flange_height', 'nut_position'),
      extrude('螺帽前段螺桿包絡', [circle(0, 0, 'shaft_dia/2')], 'nut_position'),
      extrude('螺帽後段螺桿包絡', [circle(0, 0, 'shaft_dia/2')], 'length-nut_position-nut_length', 'nut_position+nut_length'),
    ],
    volume: (p) => Math.PI / 4 * (p.shaft_dia ** 2 * p.length + (p.nut_dia ** 2 - p.shaft_dia ** 2) * p.nut_length + (p.flange_dia ** 2 - p.nut_dia ** 2) * p.flange_height),
    edit: { length: 700 },
  },
  {
    id: 'sensor', name: '圓柱近接感測器包絡', material: 'sensor', preview: 'pin',
    description: '圓柱外殼、感測端與接頭的可編輯安裝包絡。',
    parameters: { diameter: 12, length: 50, face_height: 2, connector_dia: 4, connector_length: 12 },
    limitations: ['不含真實感測距離、螺紋牙型、接線與電氣規格；請以廠商資料確認安裝。'],
    check: (p) => { if (!(p.connector_dia < p.diameter)) fail('感測器接頭必須小於外殼直徑。'); },
    features: () => [
      extrude('感測器外殼', [circle(0, 0, 'diameter/2')], 'length'),
      extrude('感測端', [circle(0, 0, 'diameter/2')], 'face_height', 'length'),
      extrude('接頭包絡', [circle(0, 0, 'connector_dia/2')], 'connector_length', '-connector_length'),
    ],
    volume: (p) => Math.PI / 4 * (p.diameter ** 2 * (p.length + p.face_height) + p.connector_dia ** 2 * p.connector_length),
    edit: { length: 60 },
  },
  {
    id: 'leveling-foot', name: '設備調整腳', material: 'steel', preview: 'knob',
    description: '圓形腳座、調整軸與六角鎖帽的參數化通用模型。',
    parameters: { pad_dia: 60, pad_thickness: 12, stem_dia: 12, stem_length: 70, nut_width: 18, nut_height: 8 },
    limitations: ['調整軸為光滑螺紋包絡；不含萬向接頭、止滑橡膠、地面接觸與承載認證。'],
    check: (p) => { if (!(p.stem_dia < p.nut_width && p.nut_width * 2 / Math.sqrt(3) < p.pad_dia && p.nut_height < p.stem_length)) fail('腳座、調整軸與鎖帽尺寸無效。'); },
    features: () => [
      extrude('圓形腳座', [circle(0, 0, 'pad_dia/2')], 'pad_thickness'),
      extrude('調整軸包絡', [circle(0, 0, 'stem_dia/2')], 'stem_length', 'pad_thickness'),
      extrude('六角鎖帽', [hexagon('nut_width')], 'nut_height', 'pad_thickness'),
    ],
    volume: (p) => Math.PI / 4 * (p.pad_dia ** 2 * p.pad_thickness + p.stem_dia ** 2 * p.stem_length) + (Math.sqrt(3) / 2 * p.nut_width ** 2 - Math.PI / 4 * p.stem_dia ** 2) * p.nut_height,
    edit: { stem_length: 80 },
  },
];

const FASTENER_RECORDS = [
  {
    id: 'generic-iso4017-hex-screw', name: '可調六角頭螺栓',
    check: p => { if (!(p.head_across_flats > p.thread_major && p.coarse_pitch < p.thread_major)) fail('螺栓頭部或牙距無效。'); },
    features: () => [
      extrude('螺桿包絡', [circle(0, 0, 'thread_major/2')], 'length'),
      extrude('六角頭', [hexagon('head_across_flats')], 'head_height', 'length'),
    ],
    volume: p => Math.PI / 4 * p.thread_major ** 2 * p.length + Math.sqrt(3) / 2 * p.head_across_flats ** 2 * p.head_height,
    seat: 'length',
  },
  {
    id: 'generic-iso4032-hex-nut', name: '可調六角螺帽',
    check: p => { if (!(p.across_flats > p.thread_major && p.coarse_pitch < p.thread_major)) fail('螺帽孔徑或牙距無效。'); },
    features: () => [
      extrude('六角螺帽', [hexagon('across_flats')], 'height'),
      cut('螺紋孔包絡', [circle(0, 0, 'thread_major/2')], 'height', 'height'),
    ],
    volume: p => (Math.sqrt(3) / 2 * p.across_flats ** 2 - Math.PI / 4 * p.thread_major ** 2) * p.height,
    seat: 'height',
  },
  {
    id: 'generic-iso7089-plain-washer', name: '可調平墊圈',
    check: p => { if (!(p.outside_diameter > p.bore_diameter)) fail('墊圈外徑必須大於孔徑。'); },
    features: () => [
      extrude('墊圈外形', [circle(0, 0, 'outside_diameter/2')], 'thickness'),
      cut('墊圈內孔', [circle(0, 0, 'bore_diameter/2')], 'thickness', 'thickness'),
    ],
    volume: p => Math.PI / 4 * (p.outside_diameter ** 2 - p.bore_diameter ** 2) * p.thickness,
    seat: 'thickness',
  },
].map(record => ({
  ...record, material: 'steel', description: '可調尺寸與安裝面，採用通用鋼材密度。', parameters: EQUIPMENT_SERIES[record.id][0].values,
  limitations: ['此為通用名目包絡，未含實體螺紋與公差，請核對採購規格。'],
  extraDatums: partId => [datum(partId, 'seat-face', 'plane', [0, 0, record.seat], [0, 0, 1])],
}));

const catalogRecord = family => Object.freeze({
  id: family.id, name: family.name, description: family.description,
  parameters: Object.freeze({ ...family.parameters }), material: family.material,
  limitations: Object.freeze([...family.limitations]), source: FORMCAD_EQUIPMENT_SOURCE,
  exampleEdit: Object.freeze({ ...family.edit }),
});
export const FORMCAD_EQUIPMENT_FAMILIES = Object.freeze(FAMILY_RECORDS.map(catalogRecord));
export const ASSEMBLY_EQUIPMENT = Object.freeze([...FORMCAD_EQUIPMENT_FAMILIES, ...FASTENER_RECORDS.map(catalogRecord)]);

function familyFor(id) {
  const family = FAMILY_RECORDS.find((entry) => entry.id === id) || FASTENER_RECORDS.find(entry => entry.id === id);
  if (!family) fail('未知設備元件類型：' + id);
  return family;
}

function checkedValues(family, parameters) {
  const values = valuesFor(parameters);
  for (const [name, value] of Object.entries(values)) {
    if (value < 0 || value > 10000 || (value === 0 && !['extension', 'nut_position'].includes(name))) fail('參數超出通用尺寸範圍：' + name);
  }
  family.check(values);
  return values;
}

function makePart({ id, name, params, features, materialSlug = 'aluminum', partNumber, source = {}, extraDatums = [] }) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(id)) fail('元件識別碼無效。');
  const partId = 'part-' + id;
  const bodyId = 'body-' + id;
  const project = createStudioV5PartProject({
    projectId: 'project-' + id, partId, bodyId, name, bodyName: name,
    partParameters: Object.entries(params).map(([name, value]) => ({ id: partId + ':param:' + name, name, value, description: name === 'pitch' ? '名目導程；本模型不生成螺旋滾道。' : typeof value === 'string' ? '由其他尺寸計算。' : 'mm' })),
    referenceGeometry: [...baseDatums(partId), ...extraDatums],
    features: features.map((feature, index) => {
      const featureId = partId + ':feature:' + (index + 1);
      const exactEntities = feature.type !== 'cut' || Boolean(feature.pattern) || feature.extensions?.exactSketchEntities === true;
      const record = { ...feature, id: featureId, extensions: { ...feature.extensions, exactSketchEntities: exactEntities } };
      if (feature.type === 'cut' && !feature.through && exactEntities) record.reversed = true;
      const entities = feature.sketch.shapes.flatMap((shape, shapeIndex) => {
        const prefix = featureId + ':profile:' + shapeIndex;
        if (shape.kind === 'circle') return [{ id: prefix + ':circle', kind: 'circle', center: [shape.x, shape.y], radius: shape.r }];
        const points = shape.kind === 'poly' ? shape.pts : [
          ['(' + shape.x + ')-(' + shape.w + ')/2', '(' + shape.y + ')-(' + shape.h + ')/2'],
          ['(' + shape.x + ')+(' + shape.w + ')/2', '(' + shape.y + ')-(' + shape.h + ')/2'],
          ['(' + shape.x + ')+(' + shape.w + ')/2', '(' + shape.y + ')+(' + shape.h + ')/2'],
          ['(' + shape.x + ')-(' + shape.w + ')/2', '(' + shape.y + ')+(' + shape.h + ')/2'],
        ];
        return points.map((point, edge) => ({ id: prefix + ':edge:' + edge, kind: 'line', a: point, b: points[(edge + 1) % points.length] }));
      });
      record.sketch = { ...feature.sketch, id: featureId + ':sketch', name: feature.name, entities, groups: [] };
      return record;
    }),
    materials: FORMCAD_EQUIPMENT_MATERIALS.map((entry) => structuredClone(entry)),
    partMetadata: { partNumber, revision: 'A', description: name, material: FORMCAD_EQUIPMENT_MATERIALS.find((entry) => entry.id.endsWith('-' + materialSlug))?.name, designStatus: 'generic-reference', provenance: { ...FORMCAD_EQUIPMENT_SOURCE, ...source } },
    partExtensions: { formcadEquipment: { schema: 'formcad.equipment/v1', ...source } },
    metadata: { modelPolicy: 'editable-exact-nominal-geometry', costManagement: false },
  });
  project.partDefinitions[0].bodies[0].materialId = 'material-formcad-' + materialSlug;
  project.partDefinitions[0].bodies[0].appearanceId = 'appearance-formcad-' + materialSlug;
  return prepareStudioV5Project(project);
}

export function createEquipmentProject(familyId, overrides = {}, options = {}) {
  const family = familyFor(familyId);
  for (const name of Object.keys(overrides)) if (!Object.hasOwn(family.parameters, name)) fail('未知元件參數：' + name);
  const parameters = { ...family.parameters, ...overrides };
  checkedValues(family, parameters);
  const id = options.id || 'formcad-' + familyId;
  const partId = 'part-' + id;
  return makePart({
    id, name: options.name || family.name, params: parameters,
    partNumber: options.partNumber || 'FC-' + familyId.toUpperCase(),
    materialSlug: family.material, features: family.features(),
    extraDatums: family.extraDatums?.(partId) || [],
    source: { familyId, limitations: [...family.limitations], nominalParameters: Object.keys(family.parameters) },
  });
}

export function updateEquipmentParameters(project, partId, patch) {
  const candidate = structuredClone(project);
  const part = candidate.partDefinitions.find((entry) => entry.id === partId);
  if (!part) fail('找不到設備元件。');
  const family = familyFor(part.extensions?.formcadEquipment?.familyId);
  const byName = new Map(part.parameters.map((parameter) => [parameter.name, parameter]));
  for (const [name, value] of Object.entries(patch)) {
    if (!Object.hasOwn(family.parameters, name) || !byName.has(name)) fail('未知元件參數：' + name);
    byName.get(name).value = value;
  }
  checkedValues(family, Object.fromEntries(part.parameters.map((parameter) => [parameter.name, parameter.value])));
  return prepareStudioV5Project(candidate);
}

export function setEquipmentIdentity(input, partId, { series, model, source, version, mounting, partNumber }) {
  const project = structuredClone(input);
  const part = project.partDefinitions.find(item => item.id === partId);
  const family = familyFor(part?.extensions?.formcadEquipment?.familyId);
  if (!partNumber || project.partDefinitions.some(item => item.id !== partId && item.metadata?.partNumber === partNumber)) {
    fail('請使用唯一料號。 / Use a unique part number.');
  }
  const specification = EQUIPMENT_SERIES[family.id]?.find(item => item.id === series);
  if (series && !specification) fail('未知規格。 / Unknown specification.');
  if (specification && Object.entries(specification.values).some(([key, value]) => part.parameters.find(item => item.name === key)?.value !== value)) {
    fail('參數與系列不一致，請選擇自訂尺寸。 / Dimensions differ from the selected series.');
  }
  if ([model, source, version].some(Boolean) && ![model, source, version].every(Boolean)) {
    fail('填寫原廠型號時需一併填寫來源和版本。 / Provide the model, source and revision together.');
  }
  const properties = { ...part.metadata.properties };
  const refs = part.referenceGeometry.map(item => item.name);
  if (mounting && !refs.includes(mounting)) fail('安裝參照不存在。 / Unknown mounting datum.');
  const info = { series: series || 'custom', model, source: source || FORMCAD_EQUIPMENT_SOURCE.title,
    version: version || String(FORMCAD_EQUIPMENT_SOURCE.version), mounting: mounting || refs[0] };
  Object.assign(properties, { '設備規格': info.series, '資料來源': info.source, '資料版本': info.version, '安裝參照': info.mounting });
  Object.assign(part.metadata, { properties, partNumber, manufacturerModel: model || '', classification: model ? '使用者提供型號，幾何待核對' : '通用參考件' });
  part.extensions.formcadEquipment.selection = info;
  return prepareStudioV5Project(project);
}

export function changeEquipmentSeries(project, partId, selection) {
  const part = project.partDefinitions.find(item => item.id === partId);
  const familyId = part?.extensions?.formcadEquipment?.familyId;
  const spec = EQUIPMENT_SERIES[familyId]?.find(item => item.id === selection.series);
  if (!spec) fail('未知規格。 / Unknown specification.');
  for (const assembly of project.assemblyDefinitions) for (const occurrence of assembly.occurrences) {
    if (occurrence.definition.partId === partId && Object.keys(occurrence.parameterOverrides || {}).length) {
      fail('請先移除實例參數覆寫或建立獨立副本。 / Clear occurrence overrides or make an independent copy first.');
    }
  }
  const candidate = updateEquipmentParameters(project, partId, spec.values);
  return setEquipmentIdentity(candidate, partId, selection);
}

export function equipmentAnalyticVolume(familyId, parameters = {}) {
  const family = familyFor(familyId);
  return family.volume(checkedValues(family, { ...family.parameters, ...parameters }));
}

function projectShell(id, name) {
  return {
    schemaVersion: 5, projectId: id, name, units: 'mm', parameters: [], materials: [],
    partDefinitions: [], assemblyDefinitions: [], resources: [], partConfigurationSets: [],
    metadata: {
      templateId: id, templateCategory: 'Equipment', modelPolicy: 'editable-exact-equipment-layout',
      provenance: { ...FORMCAD_EQUIPMENT_SOURCE },
      limitations: ['示範用配置，未完成製造放行、採購選型、耐壓／負載／安全驗證。', '可編輯精確幾何、組合、PN 與 BOM；不代表所有整機驗收情境已完成。'],
    },
    extensions: { drawingBook: {
      schema: 'partmode.drawing-book/v1', sequence: 1, title: name + '工程圖', activeSheetId: 'sheet-000001',
      sheets: [{ id: 'sheet-000001', name: '總組合圖', format: { kind: 'template', templateId: 'iso-a3-landscape', id: 'iso-a3-landscape', name: 'ISO A3 landscape', standard: 'ISO', size: 'A3', widthMm: 420, heightMm: 297, projection: 'third-angle', titleBlock: 'iso-default' }, scale: 'fit', views: ['front', 'top', 'right', 'iso'], tangentEdges: 'visible', alignments: [], description: '設備配置與零件表' }],
    } },
  };
}

function addPart(project, source) {
  for (const part of source.partDefinitions) {
    if (project.partDefinitions.some((entry) => entry.id === part.id)) fail('重複零件定義：' + part.id);
    project.partDefinitions.push(structuredClone(part));
  }
  for (const material of source.materials) if (!project.materials.some((entry) => entry.id === material.id)) project.materials.push(structuredClone(material));
  for (const configuration of source.partConfigurationSets || []) project.partConfigurationSets.push(structuredClone(configuration));
  return source.partDefinitions[0];
}

function assembly(id, name) {
  return { id, name, parameters: [], occurrences: [], mates: [], occurrencePatterns: [], explodedViews: [], sectionViews: [], metadata: { displayMode: 'shaded-edges' } };
}

function placement(position, rotation) {
  const translation = studioV5TranslationMatrix(position);
  return rotation ? studioV5MultiplyMatrices(translation, studioV5RotationMatrix(rotation[0], rotation[1])) : translation;
}

function occurrence(owner, part, suffix, position = [0, 0, 0], rotation = null, extra = {}) {
  const result = {
    id: owner.id + ':occ:' + suffix, name: extra.name || part.name,
    definition: part.occurrences ? { kind: 'assembly', assemblyId: part.id } : { kind: 'part', partId: part.id },
    baseTransform: placement(position, rotation), fixed: true, suppressed: false, visible: true, ...extra,
  };
  owner.occurrences.push(result);
  return result;
}

function plateProject(id, name, width, depth, height, holeDia = 6.5, extraDatums = []) {
  return makePart({
    id, name, partNumber: 'FC-' + id.toUpperCase(), params: { width, depth, height, hole_dia: holeDia }, extraDatums,
    features: [extrude('板件外形', [rect(0, 0, 'width', 'depth')], 'height'), cut('四個安裝通孔', [-1, 1].flatMap((x) => [-1, 1].map((y) => circle(x + '*(width/2-15)', y + '*(depth/2-15)', 'hole_dia/2'))), 'height', 'height')],
    source: { role: 'authored-mounting-plate' },
  });
}

function mateReference(component, role, datumRole) {
  return { ownerKind: 'datum', ownerId: idForDatum(component.definition.partId, datumRole), occurrencePath: [component.id], semanticPath: { role }, signature: { role: datumRole } };
}

function addFrame(project, owner, prefix, width, depth, height, baseZ = 50) {
  const xPart = addPart(project, createEquipmentProject('aluminum-extrusion', { length: width - 80 }, { id: prefix + '-x', name: 'X 向鋁擠型', partNumber: 'FC-FRAME-X-' + (width - 80) }));
  const yPart = addPart(project, createEquipmentProject('aluminum-extrusion', { length: depth - 80 }, { id: prefix + '-y', name: 'Y 向鋁擠型', partNumber: 'FC-FRAME-Y-' + (depth - 80) }));
  const zPart = addPart(project, createEquipmentProject('aluminum-extrusion', { length: height, bore_dia: 8.5 }, { id: prefix + '-z', name: '垂直鋁擠型', partNumber: 'FC-FRAME-Z-' + height }));
  const foot = addPart(project, createEquipmentProject('leveling-foot', { stem_dia: 8, stem_length: 50, nut_width: 14 }, { id: prefix + '-foot', partNumber: 'FC-FOOT-60-8' }));
  for (const x of [-1, 1]) for (const y of [-1, 1]) {
    occurrence(owner, zPart, 'post-' + x + '-' + y, [x * (width / 2 - 20), y * (depth / 2 - 20), baseZ]);
    occurrence(owner, foot, 'foot-' + x + '-' + y, [x * (width / 2 - 20), y * (depth / 2 - 20), 0]);
  }
  for (const z of [baseZ + 50, baseZ + height - 20]) {
    for (const y of [-1, 1]) occurrence(owner, xPart, 'beam-x-' + y + '-' + z, [-width / 2 + 40, y * (depth / 2 - 20), z], [[0, 1, 0], 90]);
    for (const x of [-1, 1]) occurrence(owner, yPart, 'beam-y-' + x + '-' + z, [x * (width / 2 - 20), -depth / 2 + 40, z], [[1, 0, 0], -90]);
  }
}

export function createAutomationProject() {
  const project = projectShell('formcad-automation-cell', '自動化定位與壓合設備');
  const frame = assembly('assembly-automation-frame', '機台框架');
  const motion = assembly('assembly-automation-motion', '線性定位模組');
  const tool = assembly('assembly-automation-tool', '壓合與感測模組');
  addFrame(project, frame, 'automation-frame', 800, 600, 670);
  const table = addPart(project, plateProject('automation-table', '工作台面', 800, 600, 12));
  occurrence(frame, table, 'table', [0, 0, 720]);
  const railProject = createEquipmentProject('linear-rail', { length: 440 }, { id: 'automation-rail', partNumber: 'FC-RAIL-20-440' });
  const railDefinition = railProject.partDefinitions[0];
  railDefinition.referenceGeometry.push(
    datum(railDefinition.id, 'pair-axis-y', 'axis', [120, 0, 'height'], [0, 1, 0]),
    datum(railDefinition.id, 'pair-plane-y', 'plane', [120, 0, 'height'], [0, 1, 0]),
  );
  const rail = addPart(project, railProject);
  const leftRail = occurrence(motion, rail, 'rail-left', [-120, 0, 750]);
  occurrence(motion, rail, 'rail-right', [120, 0, 750]);
  const support = addPart(project, plateProject('automation-rail-support', '滑軌墊座', 60, 440, 18));
  occurrence(motion, support, 'support-left', [-120, 0, 732]);
  occurrence(motion, support, 'support-right', [120, 0, 732]);
  const carriageId = 'part-automation-carriage';
  const carriagePart = addPart(project, plateProject('automation-carriage', '活動定位治具板', 300, 120, 20, 6.5, [
    datum(carriageId, 'guide-axis-y', 'axis', [0, 0, 0], [0, 1, 0]),
    datum(carriageId, 'guide-plane-y', 'plane', [0, 0, 0], [0, 1, 0]),
  ]));
  const carriage = occurrence(motion, carriagePart, 'carriage', [0, 0, 765], null, { fixed: false });
  motion.mates.push({
    id: 'mate-automation-slide', name: '治具沿滑軌運動', kind: 'slider', occurrenceIds: [leftRail.id, carriage.id],
    references: [mateReference(leftRail, 'anchor', 'pair-axis-y'), mateReference(carriage, 'moving', 'guide-axis-y')], suppressed: false,
  }, {
    id: 'mate-automation-travel', name: '治具行程 ±100 mm', kind: 'limit-distance', occurrenceIds: [leftRail.id, carriage.id],
    references: [mateReference(leftRail, 'anchor', 'pair-plane-y'), mateReference(carriage, 'moving', 'guide-plane-y')], suppressed: false,
    extensions: { advancedMate: studioAdvancedMateExtension('limit-distance', { minimum: -100, maximum: 100 }) },
  });
  const screw = addPart(project, createEquipmentProject('ballscrew', { length: 490, nut_position: 225 }, { id: 'automation-ballscrew', partNumber: 'FC-BS-16-490' }));
  occurrence(motion, screw, 'ballscrew', [0, -245, 745], [[1, 0, 0], -90]);
  const motor = addPart(project, createEquipmentProject('motor', {}, { id: 'automation-motor' }));
  occurrence(motion, motor, 'motor', [0, -353, 745], [[1, 0, 0], -90]);
  const bearing = addPart(project, createEquipmentProject('bearing', { bore_dia: 16, width: 12 }, { id: 'automation-bearing' }));
  occurrence(motion, bearing, 'bearing-front', [0, -245, 745], [[1, 0, 0], -90]);
  occurrence(motion, bearing, 'bearing-back', [0, 233, 745], [[1, 0, 0], -90]);
  const post = addPart(project, createEquipmentProject('aluminum-extrusion', { length: 350 }, { id: 'automation-gantry-post', partNumber: 'FC-GANTRY-POST-350' }));
  for (const x of [-300, 300]) occurrence(tool, post, 'gantry-post-' + x, [x, 0, 732]);
  const beam = addPart(project, createEquipmentProject('aluminum-extrusion', { length: 560 }, { id: 'automation-gantry-beam', partNumber: 'FC-GANTRY-BEAM-560' }));
  occurrence(tool, beam, 'gantry-beam', [-280, 0, 1062], [[0, 1, 0], 90]);
  const cylinder = addPart(project, createEquipmentProject('pneumatic-cylinder', { length: 180, extension: 65 }, { id: 'automation-cylinder', partNumber: 'FC-CYL-32-100' }));
  occurrence(tool, cylinder, 'cylinder', [0, 0, 1030], [[0, 1, 0], 180]);
  const bracket = addPart(project, plateProject('automation-cylinder-mount', '氣缸安裝板', 180, 100, 12));
  occurrence(tool, bracket, 'cylinder-mount', [0, 0, 1030]);
  const sensor = addPart(project, createEquipmentProject('sensor', {}, { id: 'automation-sensor' }));
  for (const y of [-150, 150]) occurrence(tool, sensor, 'sensor-' + y, [150, y, 760], [[0, 1, 0], -90]);
  const fastener = addPart(project, createStandardPartProject('iso4017-hex-screw'));
  const fastenerSelection = getStandardPartCatalogSelection('iso4017-hex-screw', 'M6x20');
  for (let index = 0; index < 24; index++) {
    const side = index < 12 ? -1 : 1;
    occurrence(frame, fastener, 'mount-bolt-' + index, [side * 365, -250 + (index % 12) * 45, 712], null, { parameterOverrides: { ...fastenerSelection.parameterOverrides }, name: fastenerSelection.partNumber });
  }
  const root = assembly('assembly-automation', '自動化定位與壓合設備');
  for (const module of [frame, motion, tool]) occurrence(root, module, module.id);
  project.assemblyDefinitions.push(frame, motion, tool, root);
  project.rootDocument = { kind: 'assembly', assemblyId: root.id };
  project.metadata.mechanism = { movingOccurrenceId: carriage.id, owningAssemblyId: motion.id, sliderMateId: 'mate-automation-slide', travelMateId: 'mate-automation-travel', minimumMm: -100, maximumMm: 100, expectedFreeDegrees: 1 };
  return prepareStudioV5Project(project);
}

function chamberProject(id, diameter) {
  return makePart({
    id, name: '獨立製程腔體 ' + diameter, materialSlug: 'stainless', partNumber: 'FC-CHAMBER-' + diameter,
    params: { diameter, height: 650, wall: 6, floor: 12, flange_dia: diameter + 40, flange_height: 20, bolt_pcd: diameter + 20, bolt_dia: 8.5, bolt_count: 12 },
    features: [
      extrude('圓形腔體外形', [circle(0, 0, 'diameter/2')], 'height'),
      extrude('底部法蘭', [circle(0, 0, 'flange_dia/2')], 'flange_height'),
      extrude('頂部法蘭', [circle(0, 0, 'flange_dia/2')], 'flange_height', 'height-flange_height'),
      cut('腔體內孔', [circle(0, 0, 'diameter/2-wall')], 'height', 'height'),
      extrude('腔體底板', [circle(0, 0, 'diameter/2')], 'floor'),
      cut('底部法蘭固定孔', [circle('bolt_pcd/2', 0, 'bolt_dia/2')], 'flange_height', 'flange_height', false, { pattern: { kind: 'circular', n: 'bolt_count', cx: 0, cy: 0 } }),
      cut('頂部法蘭固定孔', [circle('bolt_pcd/2', 0, 'bolt_dia/2')], 'flange_height', 'height', false, { pattern: { kind: 'circular', n: 'bolt_count', cx: 0, cy: 0 } }),
    ],
    source: { role: 'independent-process-chamber', limitations: ['通用開口腔體；未作耐壓、真空、熱變形、密封或製程驗證。'] },
  });
}

function lidProject(id, diameter) {
  return makePart({
    id, name: '製程腔體上蓋 ' + diameter, materialSlug: 'stainless', partNumber: 'FC-LID-' + diameter,
    params: { diameter: diameter + 40, height: 20, port_dia: 80, bolt_pcd: diameter + 20, bolt_dia: 8.5, bolt_count: 12 },
    features: [extrude('上蓋', [circle(0, 0, 'diameter/2')], 'height'), cut('中央介面孔', [circle(0, 0, 'port_dia/2')], 'height', 'height'), cut('上蓋固定孔', [circle('bolt_pcd/2', 0, 'bolt_dia/2')], 'height', 'height', true, { pattern: { kind: 'circular', n: 'bolt_count', cx: 0, cy: 0 } })],
    source: { role: 'process-chamber-lid' },
  });
}

export function createProcessProject(options = {}) {
  const moduleCount = options.moduleCount ?? 3;
  if (!Number.isInteger(moduleCount) || moduleCount < 1 || moduleCount > 6) fail('製程模組數必須介於 1 與 6。');
  const project = projectShell('formcad-process-equipment', '多腔體大型製程設備');
  const root = assembly('assembly-process-equipment', '多腔體製程設備');
  const fastener = addPart(project, createStandardPartProject('iso4017-hex-screw'));
  const fastenerSelection = getStandardPartCatalogSelection('iso4017-hex-screw', 'M8x25');
  const rail = addPart(project, createEquipmentProject('linear-rail', { length: 700 }, { id: 'process-service-rail' }));
  const motor = addPart(project, createEquipmentProject('motor', {}, { id: 'process-service-motor' }));
  const sensor = addPart(project, createEquipmentProject('sensor', {}, { id: 'process-sensor' }));
  for (let index = 0; index < moduleCount; index++) {
    const prefix = 'process-module-' + (index + 1);
    const module = assembly('assembly-' + prefix, '獨立製程模組 ' + (index + 1));
    addFrame(project, module, prefix + '-frame', 900, 800, 200);
    const deck = addPart(project, plateProject(prefix + '-deck', '製程承載板 ' + (index + 1), 900, 800, 20, 8.5));
    occurrence(module, deck, 'deck', [0, 0, 250]);
    const diameter = 500 + index * 20;
    const chamber = addPart(project, chamberProject(prefix + '-chamber', diameter));
    const lid = addPart(project, lidProject(prefix + '-lid', diameter));
    occurrence(module, chamber, 'chamber', [0, 0, 270]);
    occurrence(module, lid, 'lid', [0, 0, 920]);
    occurrence(module, rail, 'service-rail', [350, 60, 620], [[1, 0, 0], 90]);
    occurrence(module, motor, 'service-motor', [350, -80, 340]);
    occurrence(module, sensor, 'sensor-top', [80, 0, 940]);
    occurrence(module, sensor, 'sensor-side', [diameter / 2 + 60, 0, 600], [[0, 1, 0], -90]);
    for (let bolt = 0; bolt < 12; bolt++) {
      const angle = bolt * Math.PI / 6;
      occurrence(module, fastener, 'lid-bolt-' + bolt, [(diameter + 20) / 2 * Math.cos(angle), (diameter + 20) / 2 * Math.sin(angle), 915], null, { parameterOverrides: { ...fastenerSelection.parameterOverrides }, name: fastenerSelection.partNumber });
    }
    for (let bolt = 0; bolt < 8; bolt++) occurrence(module, fastener, 'deck-bolt-' + bolt, [bolt < 4 ? -410 : 410, -320 + (bolt % 4) * 210, 245], null, { parameterOverrides: { ...fastenerSelection.parameterOverrides }, name: fastenerSelection.partNumber });
    project.assemblyDefinitions.push(module);
    occurrence(root, module, 'module-' + index, [(index - (moduleCount - 1) / 2) * 1050, 0, 0]);
  }
  root.sectionViews.push({ id: 'section-process-center', name: '腔體中心剖視', kind: 'plane', definition: { planes: [{ normal: [0, 1, 0], offset: 0 }], cap: true, reverse: false, scopeOccurrenceIds: [], hatch: { enabled: true, spacing: 8, angle: 45, color: '#263746', fillColor: '#dbe6ec' } }, extensions: { studioDisplayOnly: true } });
  project.assemblyDefinitions.push(root);
  project.rootDocument = { kind: 'assembly', assemblyId: root.id };
  project.metadata.processModules = moduleCount;
  return prepareStudioV5Project(project);
}

function template(meta, getter) {
  return Object.freeze({ ...meta, category: 'Equipment', difficulty: 'Intermediate', get document() { return getter(); } });
}

export const FORMCAD_EQUIPMENT_TEMPLATES = Object.freeze([
  template({ id: 'formcad-automation-cell', name: '自動化定位與壓合設備', description: '框架、線性定位、壓合及感測子模組；具 1 DOF 滑動配合與 ±100 mm 行程。', preview: 'jet-engine', tags: ['自動化', '設備', '機構', '鋁擠型', '行程'], size: '800 × 600 mm 工作台', recipe: ['編輯設備零件與 PN', '拖曳活動治具並檢查行程', '儲存專案與產生 BOM'] }, createAutomationProject),
  template({ id: 'formcad-process-equipment', name: '多腔體大型製程設備', description: '三個獨立腔體模組、框架、上蓋、維護元件與螺絲，保留階層與各自零件定義。', preview: 'enclosure', tags: ['製程設備', '腔體', '階層', 'BOM'], size: '3 個獨立製程模組', recipe: ['編輯單一製程腔體', '檢查各模組與剖視', '輸出零件表與工程圖'] }, createProcessProject),
  ...FAMILY_RECORDS.map((family) => template({ id: 'formcad-' + family.id, name: family.name, description: family.description, preview: family.preview, tags: ['設備元件', '參數化', '通用', family.id], size: 'mm · 可編輯名目尺寸', recipe: ['修改尺寸參數', '檢查精確實體', '指定名稱、PN 與材料'] }, () => createEquipmentProject(family.id))),
]);
