import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';
import {
  listFolder, packFiles, readFiles, readFolder, safeName, unpackFiles, writeFolder,
} from '../src/static/studio-linked-storage.js';

const bytes = (text) => new TextEncoder().encode(text);
const assembly = '馬達 組立 (v1.2).dasm';
const part = '齒輪.dpart';
const sample = new Map([[assembly, bytes('組立')], [part, Uint8Array.of(0, 255, 70, 128)]]);

test('allows portable CAD basenames and rejects paths, devices and hidden name changes', () => {
  for (const name of [assembly, part, 'A.01 (2).DPART', '𠮷.dasm']) assert.equal(safeName(name), name);
  for (const name of [
    null, '', '.dasm', '...dpart', ' .dpart', 'p.txt', 'p.dasm ', 'p.dasm\n', 'C:part.dpart',
    '../a.dasm', '..\\b.dpart', 'a/b.dpart', 'a\0b.dpart', 'NUL.dpart', 'aux .1.dasm', 'con.dasm',
    'LPT9.dasm', 'COM¹.dpart', 'conout$.dpart', 'a?.dpart', 'a\u202eb.dpart', '\udc00.dasm',
    'p\u2028evil.dasm', 'x\u0085x.dpart',
    'a'.repeat(251) + '.dasm',
  ]) assert.throws(() => safeName(name), { code: 'INVALID_NAME' });
});

test('stores raw bytes with standard ZIP UTF-8 names and CRC-32 and reads a bounded view', () => {
  const zip = packFiles(sample);
  const raw = Buffer.from(zip);
  let offset = 0;
  for (const [name, data] of sample) {
    assert.equal(raw.readUInt32LE(offset), 0x04034b50);
    assert.equal(raw.readUInt16LE(offset + 6), 0x0800);
    assert.equal(raw.readUInt16LE(offset + 8), 0);
    assert.equal(raw.readUInt32LE(offset + 14), crc32(data));
    assert.equal(raw.readUInt32LE(offset + 18), data.byteLength);
    assert.equal(raw.readUInt32LE(offset + 22), data.byteLength);
    const start = offset + 30 + raw.readUInt16LE(offset + 26);
    assert.equal(raw.toString('utf8', offset + 30, start), name);
    offset = start + data.byteLength;
    assert.deepEqual(zip.slice(start, offset), data);
  }
  assert.equal(raw.readUInt32LE(offset), 0x02014b50);
  assert.equal(raw.readUInt32LE(raw.length - 6), offset);
  const padded = new Uint8Array(zip.length + 9);
  padded.set(zip, 4);
  assert.deepEqual(unpackFiles(padded.subarray(4, -5)), sample);
});

test('rejects truncation, trailing bytes, corrupt headers, inconsistent metadata and changed payloads', () => {
  const zip = packFiles(sample);
  for (let i = 0; i < zip.length; i++) {
    assert.throws(() => unpackFiles(zip.subarray(0, i)));
    const mutated = zip.slice();
    mutated[i] ^= 1;
    assert.throws(() => unpackFiles(mutated), 'byte ' + i);
  }
  assert.throws(() => unpackFiles(new Uint8Array([...zip, 0])));
});

test('rejects unsafe or duplicate names even when local and directory records agree', () => {
  const files = new Map([['abc.dpart', bytes('1')], ['def.dpart', bytes('2')], ['one.dasm', bytes('3')]]);
  for (const badName of ['ABC.dpart', 'a/b.dpart', 'NUL.dpart', 'zzz.other']) {
    const zip = Buffer.from(packFiles(files));
    const name = 'def.dpart';
    zip.write(badName, zip.indexOf(name));
    zip.write(badName, zip.lastIndexOf(name));
    assert.throws(() => unpackFiles(zip));
  }
  for (const [field, value] of [[8, 8], [6, 1], [22, 0xffffffff]]) {
    const zip = Buffer.from(packFiles(files));
    const central = zip.readUInt32LE(zip.length - 6);
    zip.writeUInt32LE(value, field);
    zip.writeUInt32LE(value, central + field + 2);
    assert.throws(() => unpackFiles(zip));
  }
  const malformed = Buffer.from(packFiles(files));
  malformed[malformed.indexOf('abc.dpart')] = malformed[malformed.lastIndexOf('abc.dpart')] = 0xff;
  assert.throws(() => unpackFiles(malformed), { code: 'INVALID_ZIP' });
});

test('requires one assembly and at least one part, with up to 10,000 distinct parts', () => {
  for (const invalid of [
    new Map(), new Map([[assembly, bytes('a')]]), new Map([[part, bytes('b')]]),
    new Map([...sample, ['two.dasm', bytes('c')]]),
    new Map([...sample, ['A.dpart', bytes('d')], ['a.DPART', bytes('e')]]),
    new Map([...sample, ['e\u0301.dpart', bytes('a')], ['é.dpart', bytes('b')]]),
  ]) assert.throws(() => packFiles(invalid));
  const many = new Map([[assembly, bytes('a')]]);
  for (let i = 0; i < 10_000; i++) many.set(i + '.dpart', bytes(String(i)));
  assert.deepEqual(unpackFiles(packFiles(many)), many);
  many.set('extra.dpart', bytes('too many'));
  assert.throws(() => packFiles(many), { code: 'SIZE_LIMIT' });
});

test('import reads only valid, unique file selections within size limits', async () => {
  const files = [...sample].map(([name, data]) => new File([data], name));
  assert.deepEqual(await readFiles(files), sample);
  assert.deepEqual(await readFiles(files.slice(1)), new Map([[part, sample.get(part)]]));
  await assert.rejects(readFiles([...files, new File([], '齒輪.DPART')]), { code: 'DUPLICATE_NAME' });
  await assert.rejects(readFiles([...files, new File([], '../miss.dpart')]), { code: 'INVALID_NAME' });
  const mib = 1024 * 1024;
  for (const sizes of [[160 * mib + 1], [160 * mib, 96 * mib + 1], [-1], [NaN]]) {
    const oversized = sizes.map((size, i) => ({ name: i + '.dpart', size, arrayBuffer: assert.fail }));
    await assert.rejects(readFiles(oversized), { code: 'SIZE_LIMIT' });
  }
  await assert.rejects(readFiles([{ name: part, size: 2, arrayBuffer: () => new ArrayBuffer(1) }]));
});

function folder(initial) {
  const disk = new Map(initial);
  const missing = () => new DOMException('missing', 'NotFoundError');
  return {
    disk, opened: [], committed: [], aborted: [],
    async *entries() {
      for (const name of disk.keys()) yield [name, { kind: 'file' }];
      yield ['folder.dasm', { kind: 'directory' }];
    },
    async getFileHandle(name, { create = false } = {}) {
      this.opened.push(name);
      await this.beforeOpen?.(name, create);
      if (!disk.has(name)) {
        if (!create) throw missing();
        disk.set(name, new Uint8Array());
      }
      return {
        name, kind: 'file',
        getFile: async () => {
          if (!disk.has(name)) throw missing();
          return new File([disk.get(name)], name);
        },
        createWritable: async () => {
          let staged;
          return {
            write: async (data) => {
              staged = data.slice();
              await this.onWrite?.(name);
            },
            close: async () => {
              await this.beforeClose?.(name);
              disk.set(name, staged);
              this.committed.push(name);
              await this.afterClose?.(name);
            },
            abort: async () => this.aborted.push(name),
          };
        },
      };
    },
    async removeEntry(name) {
      disk.delete(name);
    },
  };
}

const hashes = (files) => new Map([...files].map(([name, data]) =>
  [name, createHash('sha256').update(data).digest('hex')]));

test('folder selection lists safe files only and opens only requested files, omitting missing names', async () => {
  const dir = folder([...sample, ['AUX.dpart', bytes('no')], ['other.txt', bytes('no')]]);
  assert.deepEqual(new Set(await listFolder(dir)), new Set(sample.keys()));
  assert.deepEqual(dir.opened, []);
  assert.deepEqual(await readFolder(dir, [part, 'gone.dpart']), new Map([[part, sample.get(part)]]));
  assert.deepEqual(dir.opened, [part, 'gone.dpart']);
  await assert.rejects(readFolder(dir, [assembly, '../other.dpart']), { code: 'INVALID_NAME' });
  assert.deepEqual(dir.opened, [part, 'gone.dpart']);
  dir.beforeOpen = () => { throw new DOMException('denied', 'NotAllowedError'); };
  await assert.rejects(readFolder(dir, [part]), { name: 'NotAllowedError' });
});

test('bounded file reads preserve the selected order', async () => {
  let active = 0;
  let peak = 0;
  const inputs = Array.from({ length: 60 }, (_, i) => ({
    name: i + '.dpart', size: 1,
    async arrayBuffer() {
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setImmediate(resolve));
      active--;
      return Uint8Array.of(i).buffer;
    },
  }));
  const result = await readFiles(inputs);
  assert.deepEqual([...result.keys()], inputs.map(file => file.name));
  assert.ok(peak <= 8);
});

test('commits parts before the assembly, skips identical files and allows a single part edit', async () => {
  const dir = folder();
  assert.deepEqual(await writeFolder(dir, sample, new Map()), { written: [part, assembly], unchanged: [] });
  assert.deepEqual(dir.committed, [part, assembly]);
  assert.deepEqual(dir.disk, sample);
  const repeat = await writeFolder(dir, sample, new Map());
  assert.deepEqual(repeat.written, []);
  assert.deepEqual(new Set(repeat.unchanged), new Set(sample.keys()));
  const edit = new Map([[part, bytes('edited')]]);
  dir.opened.length = 0;
  assert.deepEqual(await writeFolder(dir, edit, hashes(sample)), { written: [part], unchanged: [] });
  assert.deepEqual(new Set(dir.opened), new Set([part]));
  assert.deepEqual(dir.disk, new Map([...sample, ...edit]));
  assert.deepEqual(dir.committed, [part, assembly, part]);
});

test('preflights the entire save before creating a file or replacing unknown, modified or missing data', async () => {
  const updates = new Map([['new.dpart', bytes('new')], [part, bytes('edit')], [assembly, bytes('next')]]);
  for (const [disk, expected] of [
    [sample, hashes(new Map([[part, sample.get(part)]]))],
    [new Map([...sample, [assembly, bytes('external')]]), hashes(sample)],
    [new Map([[part, sample.get(part)]]), hashes(sample)],
  ]) {
    const dir = folder(disk);
    await assert.rejects(writeFolder(dir, updates, expected), { code: 'FILE_CONFLICT' });
    assert.deepEqual(dir.disk, disk);
    assert.deepEqual(dir.committed, []);
  }
});

test('rechecks for changes before writing each file and again before committing staged data', async () => {
  const updates = new Map([[part, bytes('edit')], [assembly, bytes('next')]]);
  for (const timing of ['beforeOpen', 'onWrite']) {
    const dir = folder(sample);
    dir[timing] = (name) => {
      if (name === assembly && dir.committed.includes(part)) dir.disk.set(assembly, bytes('external'));
    };
    await assert.rejects(writeFolder(dir, updates, hashes(sample)), { code: 'FILE_CONFLICT' });
    assert.deepEqual(dir.disk, new Map([...sample, [assembly, bytes('external')]]));
    assert.ok(!dir.committed.includes(assembly));
  }
});

test('never overwrites a file that appeared during creation or recreates a missing original', async () => {
  const appeared = folder();
  appeared.beforeOpen = (name, create) => {
    if (create) appeared.disk.set(name, bytes('created elsewhere'));
  };
  const update = new Map([[part, bytes('next')]]);
  await assert.rejects(writeFolder(appeared, update, new Map()), { code: 'FILE_CONFLICT' });
  assert.deepEqual(appeared.disk.get(part), bytes('created elsewhere'));
  const disappeared = folder(sample);
  disappeared.beforeOpen = () => {
    if (disappeared.opened.length === 2) disappeared.disk.delete(part);
  };
  await assert.rejects(writeFolder(disappeared, update, hashes(sample)), { code: 'FILE_CONFLICT' });
  assert.ok(!disappeared.disk.has(part));
});

test('save uses the supplied bytes and expected versions as of the start of the call', async () => {
  const dir = folder(sample);
  const update = new Map([[part, bytes('original')]]);
  const expected = hashes(sample);
  const pending = writeFolder(dir, update, expected);
  update.get(part).fill(0);
  update.clear();
  expected.clear();
  await pending;
  assert.deepEqual(dir.disk.get(part), bytes('original'));
});

test('aborts failed writes, restores old bytes and removes only newly created files', async () => {
  const updates = new Map([[part, bytes('edit')], ['new.dpart', bytes('new')], [assembly, bytes('next')]]);
  for (const target of ['new.dpart', assembly]) {
    const dir = folder(sample);
    dir.beforeClose = (name) => { if (name === target) throw new Error('disk full'); };
    await assert.rejects(writeFolder(dir, updates, hashes(sample)), { code: 'WRITE_FAILED' });
    assert.deepEqual(dir.disk, sample);
    assert.deepEqual(dir.aborted, [target]);
  }
});

test('failed saves preserve concurrent edits and report incomplete rollback', async () => {
  const dir = folder(sample);
  dir.onWrite = (name) => {
    if (name !== assembly) return;
    dir.disk.set(part, bytes('external'));
    throw new Error('disk full');
  };
  const updates = new Map([[part, bytes('edit')], ['new.dpart', bytes('new')], [assembly, bytes('next')]]);
  await assert.rejects(writeFolder(dir, updates, hashes(sample)), { code: 'ROLLBACK_INCOMPLETE' });
  assert.deepEqual(dir.disk, new Map([...sample, [part, bytes('external')]]));
});

for (const [state, data, code] of [
  ['unchanged', sample.get(part), 'FILE_CONFLICT'],
  ['already written', bytes('edit'), 'ROLLBACK_INCOMPLETE'],
]) {
  test('rolls back the assembly when an ' + state + ' part changes during assembly commit', async () => {
    const dir = folder(sample);
    const external = bytes('mine');
    dir.afterClose = (name) => {
      if (name !== assembly) return;
      dir.afterClose = undefined;
      dir.disk.set(part, external);
    };
    const updates = new Map([[part, data], ['new.dpart', bytes('new')], [assembly, bytes('next')]]);
    await assert.rejects(writeFolder(dir, updates, hashes(sample)), { code });
    assert.deepEqual(dir.disk, new Map([...sample, [part, external]]));
  });
}

test('fails the save if an unchanged part disappears during assembly commit', async () => {
  const dir = folder(sample);
  dir.afterClose = (name) => {
    if (name === assembly && dir.committed.length === 1) dir.disk.delete(part);
  };
  const updates = new Map([...sample, [assembly, bytes('next')]]);
  await assert.rejects(writeFolder(dir, updates, hashes(sample)), { code: 'FILE_CONFLICT' });
  assert.deepEqual(dir.disk, new Map([[assembly, sample.get(assembly)]]));
});

test('preserves a replaced assembly and restores earlier writes when the final commit conflicts', async () => {
  const dir = folder(sample);
  dir.afterClose = (name) => {
    if (name !== assembly) return;
    dir.afterClose = undefined;
    dir.disk.set(assembly, bytes('mine'));
  };
  const updates = new Map([[part, bytes('edit')], [assembly, bytes('next')]]);
  await assert.rejects(writeFolder(dir, updates, hashes(sample)), { code: 'ROLLBACK_INCOMPLETE' });
  assert.deepEqual(dir.disk, new Map([...sample, [assembly, bytes('mine')]]));
});
