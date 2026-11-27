# Token Radar v3

[![make.fun competition](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![Rank](https://make.fun/badge/token-radar-01/gboy60134-ai/token-radar-v3/rank.svg)](https://make.fun/bounty/token-radar-01)
[![Reward](https://make.fun/badge/token-radar-01/gboy60134-ai/token-radar-v3/reward.svg)](https://make.fun/bounty/token-radar-01)

Entry for the make.fun bounty [Build the best token launch radar](https://make.fun/bounty/token-radar-01).

## What v3 does that v2 did not

- **Token odds from the peers' record, done properly.** A 12-month launch probability per
  protocol from an annual hazard per age band (shrunk toward the pooled hazard), multiplied
  by an age-adjusted category factor — the rate a category records tokens at, compared with
  the rate its own age mix would predict. Expected value is raw implied value × odds, and
  the board is ranked on it. TVL band was tested and dropped: the token rate is nearly flat
  across TVL bands (0.52–0.63).
- **Value as a range.** Every expected value carries an interval of ÷/× 10^0.421 ≈ 2.64×,
  from the walk-forward median error — shown in the table and in every detail view.
- **Three held-out tests, printed on the page.** Walk-forward (9 cutoffs) 0.421,
  leave-one-out 0.542, time split (older half trains, newer half tests) 0.474, against a
  global-median baseline of 0.683. Variants tried and rejected are listed in the method
  section with their numbers: growth, age, chain count, winsorised targets, Huber fit,
  weaker category shrinkage — all worse on at least two of the three tests.
- **Farm verdicts costed in $/hour.** The farm pool is 10% of the raw implied value; the
  farmer count grows with the square root of the pool; gas is priced per transaction on the
  protocol's three cheapest chains; each plan states hours (10–14), gas, the farmer's share,
  the conditional $/hour and a verdict — Farm ≥ $4/hour with odds ≥ 0.20, Watch ≥ $2/hour
  with odds ≥ 0.08, else Skip. Board: Farm 8, Watch 88, Skip 102.
- **Integrity strip on the dashboard.** Snapshot date, 40/40 watchlist coverage, row count
  and all three validation errors, visible at the top of the page.
- **A bigger, fairer board.** 198 rows: all 40 watchlist slugs plus the pre-token protocols
  the list leaves out that the snapshot itself cannot disqualify — the field guide says a
  protocol the list leaves out is no worse a subject than one on it.

## Run

```sh
node main.ts --input /path/to/kit --output /tmp/radar-out
```

Node standard library only, no network. The program fits the model, runs the three
validation tests, builds the board, copies the dashboard and screenshots, and writes
`board.json`, `data.js` and `dossier.json` (built with the kit's `vendor/makefun-board.ts`).
Two runs from different working directories produce byte-identical output.
