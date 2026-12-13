import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { studioSha256BytesHex, studioSha256TextHex } from '../src/static/studio-sha256.js';

const expected = data => createHash('sha256').update(data).digest('hex');

test('document digests match native SHA-256 for UTF-8 and multiple blocks', () => {
  for (const text of ['', 'abc', '零件 🔩\n尺寸 5 × 10 mm', 'a'.repeat(1_000_000)]) {
    assert.equal(studioSha256TextHex(text), expected(text));
  }
});

test('byte views preserve offsets, padding boundaries and high bits', () => {
  const data = Uint8Array.from({ length: 4096 }, (_, index) => (index * 137 + 255) & 255);
  const original = data.slice();
  assert.equal(studioSha256BytesHex(data.buffer), expected(data));
  for (const size of [0, 1, 55, 56, 63, 64, 65, 119, 120, 127, 128, 4093]) {
    const bytes = data.subarray(3, 3 + size);
    assert.equal(studioSha256BytesHex(bytes), expected(bytes));
    assert.equal(studioSha256BytesHex(new DataView(data.buffer, 3, size)), expected(bytes));
  }
  assert.deepEqual(data, original);
});
