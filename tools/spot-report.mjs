import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const usage = 'Usage: node tools/spot-report.mjs <games-or-backup.json>';

// Keep exported names on a single line, without terminal control characters.
function label(value) {
  return typeof value === 'string'
    ? value.replace(/[\p{Cc}\p{Bidi_Control}\s]+/gu, ' ').trim()
    : '';
}

/** Format a parsed Library export or backup. Only names and counts are used. */
export function spotReport(data) {
  if (!Array.isArray(data?.games) || !data.games.length ||
      (data.kind !== undefined && data.kind !== 'games') ||
      (data.inventory !== undefined && !Array.isArray(data.inventory))) {
    throw new Error('Expected a Library export or full backup with at least one game.');
  }

  const inventory = new Map();
  for (const item of data.inventory ?? []) {
    if (!item?.id || inventory.has(item.id)) throw new Error('Missing or duplicate inventory ID.');
    inventory.set(item.id, label(item.name));
  }

  return data.games.map((game, i) => {
    const position = `Game ${i + 1}`;
    if (!Array.isArray(game?.lines)) throw new Error(`${position} is missing its lines array.`);
    let total = 0;
    const counts = new Map();
    for (const [j, line] of game.lines.entries()) {
      const where = `${position}, line ${j + 1}`;
      const spots = line?.spots;
      if (!Number.isSafeInteger(spots) || spots < 0 || !Number.isSafeInteger(total + spots)) {
        throw new Error(`${where}: use nonnegative whole spots within the safe integer range.`);
      }
      if (!spots) continue;
      const name = inventory.get(line.invId) || label(line.name);
      if (!name && line.invId) {
        throw new Error(`${where}: linked item needs a full backup with its inventory name.`);
      }
      if (!name) throw new Error(`${where}: enter an item name before exporting.`);
      counts.set(name, (counts.get(name) ?? 0) + spots);
      total += spots;
    }
    const output = [label(game.name) || position, `Total spots: ${total}`];
    for (const [name, count] of counts) {
      output.push(`${name}: ${count} (${(100 * count / total).toFixed(2)}%)`);
    }
    return output.join('\n');
  }).join('\n\n');
}

function main(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) return console.log(usage);
  if (args.length !== 1) throw new Error(usage);
  let data;
  try {
    data = JSON.parse(readFileSync(args[0], 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    // Parser errors can include parts of a private export.
    throw new Error(error instanceof SyntaxError ? 'Invalid JSON.' : 'Cannot read the input file.');
  }
  console.log(spotReport(data));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
