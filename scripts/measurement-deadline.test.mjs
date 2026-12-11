import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measurementDeadline } from './measurement-deadline.mjs';

test('an unresponsive measurement fails without waiting for the renderer', async () => {
  await assert.rejects(measurementDeadline(new Promise(() => {}), 15, 'Renderer memory'),
    error => error.code === 'MEASUREMENT_DEADLINE' && /Renderer memory/.test(error.message));
});

test('native failure and successful measurement values remain unchanged', async () => {
  const error = new Error('actual native failure');
  await assert.rejects(measurementDeadline(Promise.reject(error), 100, 'Native build'), value => value === error);
  const result = { valid: true, actualVolume: 48_000 };
  assert.equal(await measurementDeadline(Promise.resolve(result), 100, 'Exact result'), result);
});

test('a late rejected operation after a deadline is still observed', async () => {
  let rejectOperation;
  const operation = new Promise((_, reject) => { rejectOperation = reject; });
  await assert.rejects(measurementDeadline(operation, 10, 'Late operation'), { code: 'MEASUREMENT_DEADLINE' });
  rejectOperation(new Error('renderer failed later'));
  await new Promise(resolve => setTimeout(resolve, 0));
});
