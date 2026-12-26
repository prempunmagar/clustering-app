import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectDiscriminativeDimensions as select } from '../src/utils/analysis';
import { WelchInputError } from '../src/utils/welch';

function compare(a: number[], b: number[]) {
  const ids = [...a, ...b].map((_, i) => String(i));
  const labels = Object.fromEntries(ids.map((id, i) => [id, i < a.length ? 'A' : 'B']));
  return select([...a, ...b].map(x => [x]), labels, ids, 1).dimensionStats[0];
}

function close(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} differs from ${expected}`);
}

test('unequal group sizes use separate variances and fractional degrees of freedom', () => {
  // Independently integrating both tails of Student's t gives these probabilities.
  const result = compare([1, 2], [3, 6, 8]);
  close(result.statistic, 2.7116307227332);
  close(result.pValue, 0.0917895121688639);
  close(compare([1, 4, 9, 16], [2, 3, 4, 5, 9]).pValue, 0.455320484054086);
  close(compare([4, 4, 4], [1, 2, 3, 4]).pValue, 0.102728078858402);
  close(compare([1, 2, 3], [1, 2, 3]).pValue, 1);
});

test('equal group sizes do not imply a pairing', () => {
  const original = compare([1, 2, 3], [4, 5, 6]);
  close(original.pValue, 0.0213116411287577);
  assert.deepEqual(compare([1, 2, 3], [6, 5, 4]), original);
});

test('ranking ignores row order and unlabeled rows, and breaks ties by index', () => {
  const labels = { a: 'A', b: 'A', c: 'B', d: 'B', e: 'B' };
  const rows = [[1, 1, 1], [3, 2, 2], [1, 3, 3], [2, 6, 6], [3, 8, 8], [90, -1, 0]];
  const ids = ['a', 'b', 'c', 'd', 'e', 'other'];
  const result = select(rows, labels, ids, 2);
  assert.deepEqual(result.selectedDimensions, [1, 2]);
  assert.deepEqual(select(rows.slice(0, 5), labels, ids.slice(0, 5), 2), result);
  assert.deepEqual(select(rows.reverse(), labels, ids.reverse(), 2), result);
});

test('multiple groups use the smallest two-sided p-value for each coordinate', () => {
  const labels = { a: 'A', b: 'A', c: 'B', d: 'B', e: 'C', f: 'C' };
  const rows = [[1], [2], [3], [4], [9], [10]];
  const result = select(rows, labels, Object.keys(labels), 1);
  assert.deepEqual(result.dimensionStats[0], compare([1, 2], [9, 10]));
});

test('insufficient labels, duplicate IDs and invalid values fail explicitly', () => {
  assert.throws(() => compare([1], [2, 3]), WelchInputError);
  assert.throws(() => compare([1, NaN], [2, 3]), WelchInputError);
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const rows = [[1], [2], [3], [4], [5]];
  const labels = { a: 'A', b: 'A', c: 'B', d: 'B', e: 'C' };
  assert.throws(() => select(rows, labels, ids, 1), /2 examples/);
  assert.throws(() => select(rows, { a: 'A', b: 'A' }, ids, 1), /2 groups/);
  assert.throws(() => select(rows, labels, [...ids.slice(0, 4), 'b'], 1), /unique/);
});

test('untestable coordinates cannot silently fill the requested number', () => {
  const rows = [[1, 1], [1, 2], [8, 3], [8, 6]];
  const labels = { a: 'A', b: 'A', c: 'B', d: 'B' };
  const ids = Object.keys(labels);
  assert.deepEqual(select(rows, labels, ids, 1).selectedDimensions, [1]);
  assert.throws(() => select(rows, labels, ids, 2), /within-group variation/);
});
