import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { spotReport } from '../tools/spot-report.mjs';

const run = (...args) => spawnSync(process.execPath, ['tools/spot-report.mjs', ...args], {
  cwd: fileURLToPath(new URL('../', import.meta.url)), encoding: 'utf8'
});

test('the sample runs directly with Node', () => {
  const result = run('examples/sample-set.json');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, [
    'Moonlight Medals', 'Total spots: 10', 'Eclipse medal: 1 (10.00%)',
    'Crescent medal: 3 (30.00%)', 'Starlight medal: 6 (60.00%)', ''
  ].join('\n'));
});

test('resolves current inventory names, combines matching names and omits private fields', () => {
  const data = {
    inventory: [{ id: 'private-id', name: 'Copper', cost: 123, notes: 'private' }],
    games: [
      { name: 'Test\nset', price: 456, notes: 'sensitive', lines: [
        { invId: 'private-id', name: 'Old name', spots: 1 },
        { name: 'Copper', spots: 1, value: 789 },
        { name: 'Tin', spots: 1 }
      ] },
      { name: 'Empty', lines: [{ spots: 0 }] }
    ]
  };
  assert.equal(spotReport(data),
    'Test set\nTotal spots: 3\nCopper: 2 (66.67%)\nTin: 1 (33.33%)\n\nEmpty\nTotal spots: 0');
});

test('an unnamed linked line needs a full backup, but an inline name works', () => {
  const line = { invId: 'test-id', spots: 2 };
  const data = { games: [{ lines: [line] }] };
  assert.throws(() => spotReport(data), /full backup/);
  line.name = 'Tin';
  assert.match(spotReport(data), /Tin: 2 \(100\.00%\)/);
});

test('invalid inputs and unsafe totals fail clearly', () => {
  for (const data of [null, [], {}, { games: [] }, { games: [null] }]) {
    assert.throws(() => spotReport(data), /export|lines/);
  }
  for (const spots of [-1, 1.25, null, '2', Number.MAX_SAFE_INTEGER]) {
    const lines = [{ name: 'A', spots: 1 }, { name: 'B', spots }];
    assert.throws(() => spotReport({ games: [{ lines }] }), /whole spots/);
  }
});

test('CLI errors never echo file contents or print partial output', () => {
  const result = run('tests/spot-report.test.mjs');
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, 'Invalid JSON.\n');
  assert.match(run().stderr, /Usage/);
  assert.equal(run('--help').status, 0);
});
