export async function measurementDeadline(operation, milliseconds, label) {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) throw new Error('A finite measurement deadline is required.');
  let timer;
  try {
    return await Promise.race([operation, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error(label + ' exceeded its ' + milliseconds + ' ms measurement deadline.'),
        { code: 'MEASUREMENT_DEADLINE' })), milliseconds);
    })]);
  } finally { clearTimeout(timer); }
}
