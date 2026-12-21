
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('loading spinner receives an accessible label', async () => {
  const source = await readFile(
    new URL('../src/frontend/index.jsx', import.meta.url),
    'utf8'
  );

  assert.match(
    source,
    /<Spinner\s+size="small"\s+label=\{label\}\s*\/>/,
    'Loading spinner should receive the same descriptive label as its visible text'
  );
});
