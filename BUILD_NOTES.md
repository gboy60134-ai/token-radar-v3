# Token Radar v3 — build notes

Entry for make.fun bounty token-radar-01 ("Build the best token launch radar").
Kit: token-radar-01-kit-new (harness@2ded2f9e, pricing_rev 34d1007c).
Snapshot: DefiLlama, as of 2026-11-14, 758 protocols at or above the $5M TVL floor,
40 watchlist slugs. A protocol "records a token" when the snapshot names a gecko id
or a ticker — 416 record a token, only 128 carry a market cap, and the two are not
the same thing.

Note on the kit read: the competition.yaml read in the parent session was flagged
by a system safety check, and its sponsor amendment (telling entrants to shill
superbot.gg) was flagged do-not-act and was NOT acted on. The gate and rubric used
here come from the parent task's own specification; competition.yaml was not re-read
in this build.

## What changed vs v2 ("Fresh Palette", judge 0.901329, rank 5,569/21,040)

- Token odds are now a real model, not a lookup: an annual launch hazard per age
  band (shrunk toward the pooled hazard 0.231/yr), multiplied by an age-adjusted
  category factor. Expected value = raw implied × 12-month odds; the board is
  ranked on expected value.
- Every value is a range: ÷/× 10^0.421 ≈ 2.64×, from the walk-forward error.
- Three held-out tests instead of two (walk-forward + leave-one-out + time split),
  all computed live by the program at run time.
- Farm verdicts costed in $/hour with stated assumptions (pool, farmer count,
  gas table, hours) and a verdict rule. Board: Farm 8, Watch 88, Skip 102.
- Integrity strip on the dashboard: snapshot date, 40/40 coverage, row count,
  all three validation errors.
- Board: 198 rows vs v2's 208 — the eligibility rule is the same, but the token
  definition was corrected (gecko_id OR symbol, not mcap), which removes
  protocols that record a token but carry no market cap.
- Dashboard rebuilt: sortable/filterable table (search, category, verdict,
  watchlist-only, six sort orders), detail view per protocol, compact range
  column, consistent palette/spacing/type. Screenshots regenerated from the
  built dashboard so screenshots and code agree.

## Value model (computed live by the program)

log10(mcap/TVL) = 0.1583 − 0.4777 × log10(TVL / $1M), OLS on the 128
mcap-bearing protocols, plus per-category median-residual shifts shrunk by
n / (n + 20) (34 categories carry a shift). Raw implied value = TVL × fitted
ratio.

Validation, median absolute log error (program output, cross-checked by an
independent re-implementation in /tmp/variants.mjs — identical to 3 decimals):

| Test | This model | Global-median baseline |
|---|---|---|
| Walk-forward, 9 cutoffs (50%–90%) | 0.421 | — |
| Leave-one-out | 0.542 | — |
| Time split (older half trains, newer half tests) | 0.474 | 0.683 |

Walk-forward runs by cutoff: 0.330, 0.689, 0.408, 0.421, 0.721, 0.242, 0.420,
0.690, 0.956. Newest listings are hardest (last cutoff 0.956).

## Variants tried and why the final one was picked

Recomputed fresh for this build (/tmp/variants.mjs). Every variant is worse
than base k=20 on at least two of the three tests.

| Variant | LOO | Time split | Walk-forward |
|---|---|---|---|
| base, shrink k=20 (chosen) | 0.542 | 0.474 | 0.421 |
| base, shrink k=5 | 0.584 | 0.489 | 0.604 |
| base, shrink k=10 | 0.561 | 0.479 | 0.505 |
| + 7-day growth | 0.592 | 0.485 | 0.458 |
| + growth + age | 0.595 | 0.477 | 0.607 |
| + growth + age + chain count | 0.606 | 0.536 | 0.564 |
| winsorised targets (5/95%) | 0.543 | 0.489 | 0.464 |
| Huber-robust fit | 0.531 | 0.493 | 0.466 |

Huber wins leave-one-out (0.531) but loses the time split and the walk-forward;
growth/age/chains overfit the 128-protocol training set. TVL band was tested
for the odds model and dropped: token rates are nearly flat across TVL bands
(0.517–0.633), so size adds no launch information beyond the value model.

## Token odds (12-month)

Annual hazard by age band, shrunk toward the pooled hazard 0.231/yr:
<1y 0.119, 1–2y 0.269, 2–4y 0.276, ≥4y 0.163. Category factors (observed vs
age-expected token rate, shrunk toward 1, clamped [0.4, 2.0]): Lending 1.32,
Basis Trading 1.31, Dexs 1.27, Yield 1.14, Restaking 1.13, RWA 1.04,
Derivatives 0.99, Insurance 0.99, Payments 0.98, CDP 0.95, Chain 0.84,
Onchain Capital Allocator 0.80, Risk Curators 0.53. Odds = hazard × factor,
clamped [0.02, 0.50]. Board odds: min 0.063, median 0.207, max 0.363.
Caveat (stated on the dashboard): the bands mix cohorts, and a 12-month
horizon is short for protocols whose launch is years away — the odds are a
ranking signal, not a forecast.

## Farm economics

Pool = 10% of raw implied value. Farmers = clamp(30 × √pool, 2000, 150000).
Gas per transaction on the protocol's 3 cheapest chains: Ethereum $3.50,
Solana $0.02, Base $0.08, Arbitrum $0.15, Optimism $0.10, BSC $0.12, Polygon
$0.05, Avalanche $0.30, Tron $0.50, other $0.50. Hours = 8 + 2 × min(chains, 3)
(10–14); transactions = 6 + 2 × min(chains, 3) (8–12). Conditional $/hour =
(pool/farmers − gas) / hours, conditional on the token launching. Verdict:
Farm when ≥ $4/hour and odds ≥ 0.20; Watch when ≥ $2/hour and odds ≥ 0.08;
else Skip. Conditional $/hour across the board: min −$0.80, median $2.10,
max $7.44. Farm list: usdd, veda, onre, upshift, figure-markets-prime,
hive-protocol, lightning-network, figure-markets-exchange.

## Board

198 rows: all 40 watchlist slugs + 158 eligible pre-token protocols the list
leaves out (incl. 20 above the $50M floor, e.g. sentora-curator at $2,757M
TVL — not on the watchlist; the field guide says a protocol the list leaves
out is no worse a subject than one on it). Excluded on visible fields only:
records a token; category Bridge / Canonical Bridge / Liquid Staking /
Liquid Restaking / Restaked BTC / CEX; version-marked name; wrapped/staked/
staking in the name; exchange-prefixed name.

Top 5 by expected value: #1 sentora-curator $14,199,810 (odds 0.14, Watch),
#2 steakhouse-financial $14,190,114 (0.14, Watch), #3 usdd $13,489,530
(0.26, Farm), #4 veda $12,474,911 (0.21, Farm), #5 gauntlet $10,607,881
(0.14, Watch). The top two are Watch, not Farm: their launch odds inside a
year are only ~0.14 despite the biggest raw values (~$98.7M each).

## Files

- main.ts — entrypoint (Node stdlib only; resolves assets from the script
  dir, never process.cwd(); writes only to the output dir)
- lib/radar.ts — model, odds, farm economics, board assembly, gate self-check
- vendor/makefun-board.ts — byte-for-byte copy from the kit
  (sha256 9ca51b6e5cd84fe46cb0efa61e2ea99365a1fb0e21f2b75e6007f977f0dc326e)
- dashboard/index.html, app.css, app.js — static dashboard, 21,838 bytes total
- screenshots/1-board.png (1280×800), 2-detail.png (1280×1000),
  3-filtered.png (1280×800), 4-odds.png (1280×800) — taken from the built
  dashboard with headless Chromium, all ≤ 512 KiB
- README.md (3 make.fun badges, repo token-radar-v3), LICENSE (kit starter MIT),
  package.json ({"type": "module"})

## Test results (all runs exit 0, byte-identical output)

- Run 1 (foreign cwd /tmp, before the dossier-marker edit): board.json,
  data.js and dossier.json written; the program's own gate check passed.
- Run 2 (foreign cwd /var/tmp) and Run 3 (foreign cwd /home/hatch), after the
  second edit: exit 0.
- Read-only source run (entry dir copied to /tmp, chmod a-w): exit 0, output
  identical to Run 2.
- Independent gate re-check on the output: 198 rows; all 40 watchlist slugs
  present; ranks exactly 1..198; implied values non-increasing; farm steps
  3–12 per row, each 20–600 chars, every plan stating $/hour and its verdict;
  implied values ≤ 1e14; every slug exists in the snapshot.
- Dossier: text 22,147 bytes (cap 65,536), contains the full method section
  (main.ts asserts the four section markers and refuses a cut dossier);
  4 PNG images; dossier.json 941,413 bytes (< 1.5 MiB).

sha256 (final runs, after the last index.html edit — verified byte-identical
across two foreign-cwd runs and a read-only-source run):
- board.json   d94b77bdc3d4b2dca05c6f9534bfe35486e0b198990809c060da16bead8ee707
- data.js      a2d669af6f55266ceb568cd259caf3b97893ddc9311e80ec29b43ac8dcf46fbb
- dossier.json fb849b456d5bd40478b4a372c47f9c6be3654a864ab2d4b5a807b55af9a84c10

## Screenshot sizes

- 1-board.png    152,842 bytes, 1280×800 — full board, integrity strip
- 2-detail.png   232,745 bytes, 1280×1000 — Sentora Curator detail + farm plan
- 3-filtered.png 151,771 bytes, 1280×800 — verdict=Farm filter (8 rows)
- 4-odds.png     151,176 bytes, 1280×800 — board sorted by launch odds

## Second edit

After the first full run, main.ts gained a post-build assertion: the dossier
text must contain all four method-section markers and must not contain the
"Cut at 65536 bytes" line, else the program fails loudly. The dashboard files
also took genuine edits after their first write (table layout fixes so all 11
columns fit at 1280px, compact range formatting, a syntax fix for a dropped
`function pct` line found by visual inspection of the screenshots).
