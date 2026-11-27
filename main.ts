// Token Radar v3 — entrypoint. Reads the sealed snapshot, fits the value model,
// estimates launch odds from the peers' record, costs the farm plans, and writes
// a deterministic radar: board.json, data.js, the dashboard, the screenshots and
// a dossier built with the kit's own vendor library. Node standard library only.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';
import {
  boardIssue,
  buildBoard,
  dataScript,
  parseSnapshot,
} from './lib/radar.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const MAX_SCREENSHOT_BYTES = 512 * 1024;
const LONG_SIDE_MAX = 1440;
const SHORT_SIDE_MIN = 800;

function fail(message: string): never {
  throw new Error(`token-radar-v3: ${message}`);
}

function flagValue(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : undefined;
}

function snapshotTextFrom(input: string): string {
  const st = statSync(input, { throwIfNoEntry: false });
  if (!st) fail(`input not found: ${input}`);
  if (st.isFile()) return readFileSync(input, 'utf8');
  const direct = join(input, 'snapshot.json');
  if (existsSync(direct)) return readFileSync(direct, 'utf8');
  const nested = join(input, 'input', 'snapshot.json');
  if (existsSync(nested)) return readFileSync(nested, 'utf8');
  fail(`no snapshot.json under ${input}`);
}

function pngSize(bytes: Buffer): { width: number; height: number } {
  if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
    fail('screenshot is not a PNG');
  }
  if (bytes.toString('ascii', 12, 16) !== 'IHDR') fail('screenshot PNG lacks an IHDR chunk');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function sha256Hex(bytes: Buffer | Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function main(argv: string[]): void {
  const input = flagValue(argv, '--input') ?? process.env.MAKEFUN_INPUT_DIR;
  const output = flagValue(argv, '--output') ?? process.env.MAKEFUN_OUTPUT_DIR;
  if (!input) fail('pass --input <snapshot file or kit dir> (or MAKEFUN_INPUT_DIR)');
  if (!output) fail('pass --output <dir> (or MAKEFUN_OUTPUT_DIR)');

  const snapshot = parseSnapshot(snapshotTextFrom(input));
  const { rows, meta } = buildBoard(snapshot);
  const issue = boardIssue(rows, snapshot);
  if (issue) fail(`board gate failed: ${issue}`);

  const outDir = resolve(output);
  mkdirSync(join(outDir, 'dashboard'), { recursive: true });
  mkdirSync(join(outDir, 'screenshots'), { recursive: true });

  // The board: the gate fields plus everything the dashboard shows.
  const boardBytes = Buffer.from(JSON.stringify({ rows }, null, 2) + '\n', 'utf8');
  writeFileSync(join(outDir, 'board.json'), boardBytes);
  const dataBytes = Buffer.from(dataScript(meta, rows), 'utf8');
  writeFileSync(join(outDir, 'data.js'), dataBytes);

  // The dashboard is static source; the dossier is built from these copies.
  for (const name of ['index.html', 'app.css', 'app.js']) {
    const src = join(HERE, 'dashboard', name);
    if (!existsSync(src)) fail(`missing dashboard/${name} beside main.ts`);
    writeFileSync(join(outDir, 'dashboard', name), readFileSync(src));
  }

  // Screenshots: 3-4 PNGs, each inside the size and dimension gates.
  const shotDir = join(HERE, 'screenshots');
  const shots = readdirSync(shotDir).filter((n) => !n.startsWith('.')).sort();
  if (shots.length < 3 || shots.length > 4) {
    fail(`screenshots/ holds ${shots.length} images, the gate wants 3-4`);
  }
  for (const name of shots) {
    if (!/^[A-Za-z0-9_][A-Za-z0-9._-]*\.(png|jpg|jpeg)$/.test(name)) fail(`bad screenshot name: ${name}`);
    const bytes = readFileSync(join(shotDir, name));
    if (bytes.length > MAX_SCREENSHOT_BYTES) {
      fail(`screenshots/${name} is ${bytes.length} bytes, over the 512 KiB cap`);
    }
    if (name.endsWith('.png')) {
      const { width, height } = pngSize(bytes);
      const longSide = Math.max(width, height);
      const shortSide = Math.min(width, height);
      if (longSide > LONG_SIDE_MAX || shortSide < SHORT_SIDE_MIN) {
        fail(`screenshots/${name} is ${width}x${height}, outside the dimension gate`);
      }
    }
    writeFileSync(join(outDir, 'screenshots', name), bytes);
  }

  // The dossier: the kit's vendor library reads the dashboard and screenshots
  // just written, so what the judge reads is exactly what this run produced.
  const dossier = buildDossier(outDir, {
    text_max_bytes: 65536,
    screenshots: { max: 4, max_bytes: MAX_SCREENSHOT_BYTES },
    dashboard: { max_files: 400, max_bytes: 4 * 1024 * 1024 },
  });
  // The dossier text is capped and files are shown in path order, so index.html
  // (the method write-up) is the first thing a too-large dashboard would cut.
  // Refuse to ship a dossier whose method section did not survive whole.
  const dossierText = JSON.parse(Buffer.from(dossier).toString('utf8')).text as string;
  for (const marker of ['How this radar works', 'Token odds', 'Farm economics', 'Coverage and integrity']) {
    if (!dossierText.includes(marker)) {
      fail(`dossier text lost its method section (missing "${marker}") — dashboard source is over the text cap`);
    }
  }
  if (dossierText.includes('Cut at 65536 bytes')) {
    fail('dossier text was cut at the 65536-byte cap — dashboard source must shrink');
  }
  writeFileSync(join(outDir, 'dossier.json'), dossier);

  const top = rows.slice(0, 5);
  const lines = [
    `Token Radar v3 — ${rows.length} rows, watchlist coverage ${meta.coverage}`,
    `snapshot ${meta.asOf} from ${meta.source}: ${meta.protocolCount} protocols, floor $${meta.floorUsd.toLocaleString('en-US')}`,
    `value model: log10(mcap/TVL) = ${meta.model.intercept.toFixed(4)} ${meta.model.slope.toFixed(4)}*log10(TVL/$1M), ${meta.model.trainCount} mcap protocols, ${meta.model.categoryCount} category shifts`,
    `validation (median abs log error): walk-forward ${meta.validation.walkForward.toFixed(3)}, leave-one-out ${meta.validation.loo.toFixed(3)}, time split ${meta.validation.timeSplit.toFixed(3)} vs baseline ${meta.validation.timeSplitBaseline.toFixed(3)}`,
    `launch odds: pooled annual hazard ${meta.odds.pooledHazard.toFixed(3)}, 12-month odds median ${(rows.map((r) => r.odds_12m).sort((a, b) => a - b)[Math.floor(rows.length / 2)]!).toFixed(2)}`,
    `farm verdicts: Farm ${meta.verdictCounts.Farm}, Watch ${meta.verdictCounts.Watch}, Skip ${meta.verdictCounts.Skip}`,
    `top: ${top.map((r) => `#${r.rank} ${r.name} $${r.implied_value_usd.toLocaleString('en-US')} (odds ${r.odds_12m}, ${r.verdict})`).join(' | ')}`,
    `outputs: board.json ${boardBytes.length} bytes, data.js ${dataBytes.length} bytes, dossier.json ${dossier.length} bytes`,
    `sha256 board.json ${sha256Hex(boardBytes)}`,
    `sha256 dossier.json ${sha256Hex(dossier)}`,
  ];
  console.log(lines.join('\n'));
}

main(process.argv.slice(2));
