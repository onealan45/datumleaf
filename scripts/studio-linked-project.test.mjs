import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cloneStudioTemplateDocument } from '../src/static/studio-templates.js';
import { openTree, splitTree, writeDrawing, readEnvelope, parentAssembly, assembleModule } from '../src/static/studio-linked-project.js';
import { createAssembly, splitAssembly, readPart, writePart } from '../src/static/studio-linked-documents.js';
import { packFiles, unpackFiles, safePath } from '../src/static/studio-linked-storage.js';
import { createStudioV5ComponentOccurrence, studioV5CanonicalHash, studioV5RootAssembly } from '../src/static/studio-v5-runtime-document.js';
import { studioV5IdentityMatrix } from '../src/static/studio-v5-assembly.js';
import { createStudioBom } from '../src/static/studio-bom.js';
import { studioSha256BytesHex as hash } from '../src/static/studio-sha256.js';
import { initializeStudioDrawingBook } from '../src/static/studio-drawing-book.js';

const model = '整機.dasm', part = '共用/底板.dpart';
const encode = object => new TextEncoder().encode(JSON.stringify(object));
const decode = data => JSON.parse(new TextDecoder().decode(data));
function module(name, twice = false) {
  const project = createAssembly(cloneStudioTemplateDocument('four-hole-plate'), 'shared-plate', part);
  project.document.name = studioV5RootAssembly(project.document).name = name;
  const root = studioV5RootAssembly(project.document);
  if (twice) project.document = createStudioV5ComponentOccurrence(project.document, {
    id: 'second', definition: root.occurrences[0].definition, baseTransform: [...studioV5IdentityMatrix().slice(0,12),130,0,0,1],
  });
  const tree = splitTree(splitAssembly(project.document, project.manifest), name + '/模組.dasm');
  return openTree(tree.files, tree.rootName);
}
function machine() {
  const belt = module('輸送', true), lift = module('升降');
  let parent = parentAssembly(belt, '整機');
  parent = assembleModule(parent.document, parent.manifest, belt, [400,0,0]);
  parent = assembleModule(parent.document, parent.manifest, lift, [0,300,0]);
  return splitTree(splitAssembly(parent.document, parent.manifest), model, new Map([...belt.modules, ...lift.modules]));
}
test('independent assembly files share one source via two different paths and count five placements', () => {
  const tree = machine();
  assert.deepEqual([...tree.files.keys()].sort(), [part,'升降/模組.dasm','輸送/模組.dasm',model].sort());
  const files = unpackFiles(packFiles(tree.files, model));
  assert.equal(files.entryPoint, model);
  const full = openTree(files, files.entryPoint);
  assert.equal(full.document.partDefinitions.length, 1);
  assert.equal(createStudioBom(full.document).flatRows[0].quantity, 5);
  assert.equal(createStudioBom(openTree(files,'輸送/模組.dasm').document).includedQuantity, 2);
  const plate = readPart(files.get(part));
  plate.document.parameters[0].value = 106;
  files.set(part,writePart(plate.document, plate.fileId).bytes);
  const next = openTree(files, model);
  assert.deepEqual(next.changed,[part]);
  assert.equal(next.document.partDefinitions[0].parameters[0].value,106);
  const copy = splitTree(splitAssembly(next.document, next.manifest), model, next.modules, new Map(), true);
  const fresh = openTree(copy.files, model);
  assert.notEqual(fresh.fileId, next.fileId);
  assert.notEqual(fresh.manifest.links[0].fileId,next.manifest.links[0].fileId);
  assert.equal(createStudioBom(fresh.document).includedQuantity,5);
});
test('cyclic dependencies report the chain, moved files bind by identity and mismatches fail', () => {
  const {files} = machine();
  const name = '升降/模組.dasm';
  const root = decode(files.get(model)), child = decode(files.get(name));
  child.children.push({fileName:model,fileId:root.fileId,definitionId:root.document.rootDocument.assemblyId,hash:hash(files.get(model))});
  assert.throws(() => openTree(new Map(files).set(name, encode(child)), model), /整機\.dasm → 升降\/模組\.dasm → 整機\.dasm/);
  files.set('備品/板.dpart',files.get(part));
  files.delete(part);
  assert.equal(openTree(files,model).manifest.links[0].fileName,'備品/板.dpart');
  files.delete('備品/板.dpart');
  assert.throws(() => openTree(files,model),{code:'MISSING_FILE'});
  files.set(part, writePart(cloneStudioTemplateDocument('starter-plate')).bytes);
  assert.throws(() => openTree(files,model),{code:'MISSING_FILE'});
});
test('drawing references a model instead of duplicating solids and refuses changed identities', () => {
  const tree = machine();
  const target = openTree(tree.files,model);
  const doc = initializeStudioDrawingBook(target.document,{ name:'Sheet 1', scale:0.5, views:['front','top'] });
  const data = writeDrawing(doc, { fileId:target.fileId, fileName:model, hash:hash(tree.files.get(model)) });
  assert.equal(decode(data).document,undefined);
  tree.files.set('配置.ddrw',data);
  const files = unpackFiles(packFiles(tree.files, '配置.ddrw'));
  const drawing = openTree(files,files.entryPoint);
  assert.deepEqual(drawing.document.extensions.drawingBook,doc.extensions.drawingBook);
  assert.equal(createStudioBom(drawing.document).includedQuantity,5);
  const changed = decode(data);
  changed.source.definitionId = 'other';
  assert.throws(()=>openTree(new Map(files).set('配置.ddrw',encode(changed)),'配置.ddrw'),{code:'WRONG_MODEL'});
});
test('project paths stay inside the chosen directory including ZIP paths', () => {
  for (const path of ['../a.dpart','NUL/a.dasm','x\\a.dpart','./s.ddrw','C:/板.dpart','a//p.dpart',' /b.dpart','x./b.dpart','/aa.dasm','a/../a.dpart']) {
    assert.throws(()=>safePath(path),{code:'INVALID_NAME'});
  }
  const tree=machine();
  const names=['a/b.dpart','A/B.dpart'];
  for (const name of names) tree.files.set(name,tree.files.get(part));
  assert.throws(()=>packFiles(tree.files,model),{code:'DUPLICATE_NAME'});
  assert.throws(()=>readEnvelope('壞掉.ddrw',encode({})));
});
for (const name of ['automation-cell','process-equipment']) {
  test('preserve nested example, materials, BOM and placements ' + name,()=>{
    const doc=JSON.parse(readFileSync(new URL('../examples/'+name+'.mcad', import.meta.url)));
    const tree=splitTree(splitAssembly(doc),model);
    const opened=openTree(tree.files,model);
    assert.equal(studioV5CanonicalHash(opened.document),studioV5CanonicalHash(doc));
    assert.deepEqual(createStudioBom(opened.document),createStudioBom(doc));
    assert.deepEqual(splitTree(splitAssembly(opened.document,opened.manifest),model,opened.modules).files,tree.files);
  });
}

test('a module preserves its own header and parameters when a parent accepts and saves changes',()=>{
  const child='升降/模組.dasm';
  const {files}=machine();
  const edit=openTree(files,child);
  edit.document.name='Station 2';
  edit.document.parameters.push({id:'module-gap',name:'gap',value:2.75});
  const updated=splitTree(splitAssembly(edit.document,edit.manifest),child,edit.modules);
  const full=openTree(new Map([...files,...updated.files]),model);
  assert(full.changed.includes(child));
  const saved=splitTree(splitAssembly(full.document,full.manifest),model,full.modules);
  const after=openTree(saved.files,child);
  assert.equal(after.document.name,'Station 2');
  assert.deepEqual(after.document.parameters,edit.document.parameters);
});

test('saving a drawing acknowledges referenced part versions independently of the assembly file',()=>{
  const {files}=machine(),path='整機圖.ddrw';
  const assembly=openTree(files,model);
  const reference={fileId:assembly.fileId,fileName:model,hash:hash(files.get(model))};
  const doc=initializeStudioDrawingBook(assembly.document,{name:'Assembly drawing'});
  files.set(path,writeDrawing(doc,reference));
  const source=readPart(files.get(part));
  source.document.parameters[0].value=106;
  files.set(part,writePart(source.document,source.fileId).bytes);
  const edited=openTree(files,path);
  assert.deepEqual(edited.changed,[part]);
  files.set(path,writeDrawing(edited.document,reference,edited.drawing.fileId));
  assert.deepEqual(openTree(files,path).changed,[]);
  assert.deepEqual(openTree(files,model).changed,[part]);
  source.document.parameters[0].value=80;
  files.set(part,writePart(source.document,source.fileId).bytes);
  assert.deepEqual(openTree(files,path).changed,[part]);
});

test('file paths may not silently exchange identities even with the right hashes',async()=>{
  const {writeFolder}=await import('../src/static/studio-linked-storage.js');
  const files=new Map([['A.dpart',writePart(cloneStudioTemplateDocument('four-hole-plate')).bytes],['B.dpart',writePart(cloneStudioTemplateDocument('starter-plate')).bytes]]);
  const directory={async getFileHandle(name){return {async getFile(){return new File([files.get(name)],name);},createWritable:assert.fail};}};
  const changes=new Map([['B.dpart',files.get('A.dpart')],['A.dpart',files.get('B.dpart')]]);
  await assert.rejects(writeFolder(directory,changes,new Map([...files].map(([name,data])=>[name,hash(data)]))),{code:'FILE_CONFLICT'});
});

test('rotation then translation aligns an offset hole and keeps the ends flush',async()=>{
  const {placementMatrix}=await import('../src/static/studio-linked-documents.js');
  const {studioV5TransformPoint}=await import('../src/static/studio-v5-assembly.js');
  const matrix=placementMatrix([72,22,-6],[0,0,180]);
  for (const [local,expected] of [[-72,144],[72,0],[-34,106],[36,36]]) {
    assert.equal(studioV5TransformPoint(matrix,[local,0,0])[0],expected);
  }
  assert.throws(()=>placementMatrix([0,0,0],[0,0,NaN]));
});
