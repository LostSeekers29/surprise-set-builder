'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { Script } = require('node:vm');

// Test the shipped single-file app. Compile the full script, then skip the DOM
// wiring and async startup so each test has fresh state and no network or storage.
const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
const source = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
assert.ok(source, 'Expected the inline application script in index.html');
new Script(source, { filename: 'index.html' });
const wiring = source.search(/\/\* =+ wiring =+ \*\//);
const boot = source.search(/\/\* =+ boot =+ \*\//);
const startup = source.indexOf('(async()=>', boot);
assert.ok(wiring > 0 && boot > wiring && startup > boot, 'Check app startup boundaries');
const model = new Script(source.slice(0, wiring) + source.slice(boot, startup) + `
  return { state: S, analyze, blankGame, line, invItem, starterGames, migrate,
    parseCSV, toCSV, listing(game) { G = game; return listingText(); } };
})();`);
const builder = () => model.runInNewContext();

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-8, `Expected ${expected}, got ${actual}`);
}

test('sell-out accounts for per-spot costs and percentage fees exactly once', () => {
  const { state, blankGame, line, analyze } = builder();
  state.settings.fees = {
    commission: 5, processingPct: 3, processingFlat: 0.30, supplies: 0.25, shipCover: 0.45
  };
  const game = blankGame();
  game.price = 10;
  game.target = 20;
  game.floor = 80;
  game.lines = [line({ spots: 9, cost: 4, value: 6 }), line({ cost: 24, value: 26 })];
  const result = analyze(game);
  assert.equal(result.N, 10);
  assert.equal(result.R, 100);
  assert.equal(result.C, 60);
  assert.equal(result.fees, 11);
  assert.equal(result.supT, 7);
  assert.equal(result.net, 22);
  close(result.margin, 0.22);
  close(result.rtp, 0.80);
  close(result.maxForFloor, 10);
  close(analyze({ ...game, price: result.be }).net, 0);
  close(analyze({ ...game, price: result.tgt }).margin, 0.20);
});

test('empty sets and unreachable target margins have no suggested price', () => {
  const { blankGame, line, analyze } = builder();
  const game = blankGame();
  game.lines = [line({ spots: 0 }), line({ spots: -3 })];
  const empty = analyze(game);
  assert.equal(empty.N, 0);
  assert.equal(empty.net, 0);
  assert.ok(Number.isNaN(empty.be));
  assert.ok(Number.isNaN(empty.tgt));
  game.lines.push(line({ cost: 5 }));
  game.target = 100;
  assert.ok(Number.isNaN(analyze(game).tgt));
});

test('chase odds use sampling without replacement', () => {
  const { blankGame, line, analyze } = builder();
  const game = blankGame();
  game.lines = [line({ spots: 2, tier: 'chase' }), line({ spots: 4 })];
  const result = analyze(game);
  assert.equal(result.chaseK, 2);
  close(result.firstChase, 7 / 3);
  // Of 20 possible three-spot subsets, four contain only ordinary prizes.
  close(result.stillHalf, 4 / 20);
});

test('profit projections bracket the expected path and agree at sell-out', () => {
  const { blankGame, line, analyze } = builder();
  const game = blankGame();
  game.lines = [line({ cost: 30 }), line({ cost: 1, spots: 9 })];
  const { worst, best, exp, N, net } = analyze(game);
  for (let k = 0; k <= N; k++) {
    assert.ok(worst[k] <= exp[k] + 1e-8 && exp[k] <= best[k] + 1e-8);
  }
  assert.ok(worst[1] < 0 && best[1] > 0);
  for (const path of [worst, best, exp]) close(path[N], net);
});

test('linked items follow inventory edits while spot changes affect only melt', () => {
  const { state, blankGame, line, invItem, analyze } = builder();
  const item = invItem({ metal: 'silver', oz: 0.5, qty: 4, cost: 14, value: 22 });
  state.inventory.push(item);
  const game = blankGame();
  game.lines = [line({ invId: item.id, spots: 2 })];
  state.spot.ag = 36;
  assert.equal(analyze(game).M, 36);
  state.spot.ag = 40;
  assert.equal(analyze(game).M, 40);
  assert.equal(analyze(game).V, 44);
  item.cost = 16;
  item.value = 23;
  assert.equal(analyze(game).C, 32);
  assert.equal(analyze(game).V, 46);
});

test('only other ready sets reserve stock against the current set', () => {
  const { state, blankGame, line, invItem, analyze } = builder();
  const item = invItem({ name: 'Silver round', qty: 10 });
  state.inventory.push(item);
  const set = (status, spots) => ({
    ...blankGame(), status, lines: [line({ invId: item.id, spots })]
  });
  const current = set('ready', 6);
  const other = set('ready', 5);
  state.games.push(current, other, set('draft', 4), set('ran', 4));
  const { short } = analyze(current);
  assert.equal(short.length, 1);
  assert.equal(short[0].need, 6);
  assert.equal(short[0].free, 5);
  other.status = 'draft';
  assert.equal(analyze(current).short.length, 0);
});

test('starter sets match advertised spot counts and meet the target at suggested prices', () => {
  const { starterGames, analyze } = builder();
  const starters = starterGames();
  const counts = Array.from(starters, ({ g }) => analyze(g).N);
  assert.deepEqual(counts.sort((a, b) => a - b), [75, 100, 500]);
  for (const { g } of starters) {
    const result = analyze(g);
    assert.ok(result.margin >= g.target / 100 - 1e-8, g.name);
    assert.ok(analyze({ ...g, price: g.price - 1 }).margin < g.target / 100, g.name);
  }
});

test('inventory CSV preserves quotes, commas, multiline notes and empty fields', () => {
  const { parseCSV, toCSV } = builder();
  const item = { name: 'Round, 1 oz "proof"', qty: 3, notes: 'Box 1\nShelf 2' };
  const [header, row] = parseCSV(toCSV([item]));
  assert.equal(row.length, header.length);
  for (const [key, value] of Object.entries(item)) {
    assert.equal(row[header.indexOf(key)], String(value));
  }
  assert.equal(row[header.indexOf('source')], '');
});

test('listing puts chase items first and omits zero-quantity rows from odds', () => {
  const { blankGame, line, listing } = builder();
  const game = blankGame();
  game.lines = [
    line({ name: 'Round', spots: 3 }),
    line({ name: 'Bar', tier: 'chase' }),
    line({ name: 'Removed', spots: 0 })
  ];
  const { items, desc } = listing(game);
  assert.equal(items, 'Bar x1\nRound x3');
  assert.match(desc, /Bar .*25\.0%/);
  assert.match(desc, /Round .*75\.0%/);
  assert.doesNotMatch(desc, /Removed/);
});

test('legacy backup migration uses its saved spot price once and preserves custom fees', () => {
  const { migrate } = builder();
  const migrated = migrate({
    settings: { fees: { commission: 6 } },
    spot: { ag: 40 },
    inventory: [{ name: 'Half ounce', metal: 'silver', oz: 0.5, pricing: 'spot', premium: 10 }]
  });
  assert.equal(migrated.inventory[0].value, 22);
  assert.equal(migrated.settings.fees.commission, 6);
  migrated.spot.ag = 60;
  assert.equal(migrate(migrated).inventory[0].value, 22);
});
