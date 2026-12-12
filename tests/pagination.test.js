import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAllPages } from '../services/pagination.js';

test('fetchAllPages retrieves each page until the final short page', async () => {
  const source = Array.from({ length: 7 }, (_, index) => index);
  const result = await fetchAllPages(async (start, end) => source.slice(start, end + 1), { pageSize: 3, rowCap: 20 });
  assert.deepEqual(result, { rows: source, truncated: false });
});

test('fetchAllPages marks truncation only when a row exists beyond the safety cap', async () => {
  const source = Array.from({ length: 6 }, (_, index) => index);
  const result = await fetchAllPages(async (start, end) => source.slice(start, end + 1), { pageSize: 2, rowCap: 4 });
  assert.deepEqual(result, { rows: source.slice(0, 4), truncated: true });
});

test('fetchAllPages does not mark an exact-cap dataset as truncated', async () => {
  const source = [0, 1, 2, 3];
  const result = await fetchAllPages(async (start, end) => source.slice(start, end + 1), { pageSize: 2, rowCap: 4 });
  assert.deepEqual(result, { rows: source, truncated: false });
});
