import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formcadIgesMetadata } from '../src/static/formcad-iges.js';

function model({ flag = 2, name = 'MM', scale = '1.0', separator = ',', end = ';', product = 'a,b;unit-like MM INCH' } = {}) {
  const h = text => text.length + 'H' + text;
  const fields = [h(separator), h(end), h(product), h('sample.igs'), h('test'), h('test'), '32', '308', '15', '308', '15', h('receiver'), scale, String(flag), h(name), '1', '1', h('20261210.000000'), '0.000001', '100', h(''), h(''), '11', '0', h('20261210.000000')];
  const global = fields.join(separator) + end;
  const record = (payload, section, index) => payload.padEnd(72) + section + String(index).padStart(7);
  const lines = [record('Fixture', 'S', 1)];
  for (let offset = 0, index = 1; offset < global.length; offset += 72, index++) lines.push(record(global.slice(offset, offset + 72), 'G', index));
  lines.push(record('', 'T', 1));
  return new TextEncoder().encode(lines.join('\r\n') + '\r\n');
}

test('standard IGES length flags map to explicit millimetre factors', () => {
  for (const [flag, name, source, factor] of [[1,'INCH','in',25.4],[2,'MM','mm',1],[4,'FT','ft',304.8],[5,'MI','mi',1609344],[6,'M','m',1000],[7,'KM','km',1e6],[8,'MIL','mil',0.0254],[9,'UM','um',0.001],[10,'CM','cm',10],[11,'UIN','uin',0.0000254]]) {
    const result = formcadIgesMetadata(model({ flag, name }));
    assert.equal(result.sourceUnits, source); assert.equal(result.sourceUnitScaleToMm, factor); assert.equal(result.targetUnits, 'mm');
  }
});
test('Hollerith strings and custom separators cannot spoof the unit fields', () => {
  const result = formcadIgesMetadata(model({ flag: 1, name: 'INCH', separator: '|', end: '!', product: 'MM|2|INCH!;,' }));
  assert.equal(result.sourceUnits, 'in'); assert.equal(result.modelScale, 1);
});
test('recognized source unit names recover undefined or custom flags', () => {
  for (const flag of [0,3]) {
    const result = formcadIgesMetadata(model({ flag, name: 'INCH' }));
    assert.equal(result.effectiveUnitFlag, 1); assert.equal(result.unitRecoveredFromName, true);
  }
});
test('missing, custom, conflicting or unknown unit declarations fail without an assumed scale', () => {
  for (const input of [{flag:0,name:''},{flag:3,name:'CUSTOM'},{flag:1,name:'MM'},{flag:12,name:'MM'},{flag:3,name:'inch'}]) {
    assert.throws(() => formcadIgesMetadata(model(input)), error => error.code === 'IGES_UNITS_UNRESOLVED');
  }
});
test('non-unit model scale is explicitly refused instead of silently changing dimensions', () => {
  for (const scale of ['0','2.0','-1','NaN']) assert.throws(() => formcadIgesMetadata(model({ scale })), error => error.code === 'IGES_MODEL_SCALE_UNSUPPORTED');
  assert.equal(formcadIgesMetadata(model({ scale: '1D+00' })).modelScale, 1);
});
test('malformed and truncated records are refused before entering the native parser', () => {
  assert.throws(() => formcadIgesMetadata(new TextEncoder().encode('Not IGES')), error => error.code === 'IGES_RECORD_INVALID');
  const valid = new TextDecoder().decode(model());
  const truncated = valid.split('\r\n').filter(line => line[72] !== 'T').join('\r\n');
  assert.throws(() => formcadIgesMetadata(new TextEncoder().encode(truncated)), error => error.code === 'IGES_GLOBAL_INVALID');
});
