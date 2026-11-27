// Token Radar v3 — value model, token odds, farm economics and board assembly.
// All figures come from the sealed snapshot passed in; nothing is hardcoded from
// any earlier entry. The program recomputes every number at run time.

export interface SnapProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapProtocol[];
  watchlist: string[];
}

/** A protocol "records a token" when DefiLlama names one (gecko id or ticker). */
export function recordsToken(p: SnapProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!raw || typeof raw !== 'object') throw new Error('snapshot: not an object');
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: protocols/watchlist must be arrays');
  }
  for (const p of raw.protocols) {
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number') {
      throw new Error('snapshot: bad protocol row');
    }
  }
  return raw;
}

// ------------------------------------------------------------------ small maths

export function medianOf(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export function clampNum(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

/** Ordinary least squares by Gaussian elimination on the normal equations. */
export function leastSquares(rows: number[][], target: number[]): number[] {
  const k = rows[0]!.length;
  const normal: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const rhs: number[] = new Array<number>(k).fill(0);
  for (let i = 0; i < rows.length; i++) {
    for (let r = 0; r < k; r++) {
      rhs[r]! += rows[i]![r]! * target[i]!;
      for (let c = 0; c < k; c++) normal[r]![c]! += rows[i]![r]! * rows[i]![c]!;
    }
  }
  const aug = normal.map((row, i) => [...row, rhs[i]!]);
  for (let col = 0; col < k; col++) {
    let pivot = col;
    for (let r = col + 1; r < k; r++) {
      if (Math.abs(aug[r]![col]!) > Math.abs(aug[pivot]![col]!)) pivot = r;
    }
    const tmp = aug[col]!;
    aug[col] = aug[pivot]!;
    aug[pivot] = tmp;
    const d = aug[col]![col]!;
    for (let j = col; j <= k; j++) aug[col]![j]! /= d;
    for (let r = 0; r < k; r++) {
      if (r === col) continue;
      const f = aug[r]![col]!;
      for (let j = col; j <= k; j++) aug[r]![j]! -= f * aug[col]![j]!;
    }
  }
  return aug.map((row) => row[k]!);
}

// ------------------------------------------------------------------ value model

export interface ValueModel {
  intercept: number;
  slope: number;
  /** Per-category median-residual adjustment, shrunk toward zero. */
  categoryShift: Map<string, number>;
  shrinkK: number;
  trainCount: number;
}

/** Fit log10(mcap/TVL) = intercept + slope * log10(TVL/$1M) on mcap-bearing protocols. */
export function fitValueModel(train: SnapProtocol[], shrinkK = 20): ValueModel {
  const ys = train.map((p) => Math.log10(p.mcap_usd! / p.tvl_usd));
  const xs = train.map((p) => [1, Math.log10(p.tvl_usd / 1e6)]);
  const [intercept, slope] = leastSquares(xs, ys);
  const residuals = train.map((p, i) => ys[i]! - (intercept! + slope! * xs[i]![1]!));
  const byCategory = new Map<string, number[]>();
  train.forEach((p, i) => {
    const key = p.category ?? 'Unknown';
    if (!byCategory.has(key)) byCategory.set(key, []);
    byCategory.get(key)!.push(residuals[i]!);
  });
  const categoryShift = new Map<string, number>();
  for (const [key, rs] of byCategory) {
    categoryShift.set(key, (medianOf(rs) * rs.length) / (rs.length + shrinkK));
  }
  return { intercept: intercept!, slope: slope!, categoryShift, shrinkK, trainCount: train.length };
}

export function predictLogRatio(model: ValueModel, p: SnapProtocol): number {
  const shift = model.categoryShift.get(p.category ?? 'Unknown') ?? 0;
  return model.intercept + model.slope * Math.log10(p.tvl_usd / 1e6) + shift;
}

export function rawImpliedUsd(model: ValueModel, p: SnapProtocol): number {
  return p.tvl_usd * Math.pow(10, predictLogRatio(model, p));
}

export interface Validation {
  loo: number;
  timeSplit: number;
  timeSplitBaseline: number;
  walkForward: number;
  walkForwardRuns: number[];
  walkForwardCuts: number;
}

/** Three held-out tests, all on the mcap-bearing protocols, median absolute log error. */
export function validateValueModel(listed: SnapProtocol[], shrinkK = 20): Validation {
  const absErr = (model: ValueModel, p: SnapProtocol): number =>
    Math.abs(Math.log10(p.mcap_usd! / p.tvl_usd) - predictLogRatio(model, p));

  // Leave-one-out: refit without each protocol in turn.
  const looErrors: number[] = [];
  for (let i = 0; i < listed.length; i++) {
    const rest = listed.filter((_, j) => j !== i);
    looErrors.push(absErr(fitValueModel(rest, shrinkK), listed[i]!));
  }

  // Time split: train on the older half by listed_at, test on the newer half.
  const dated = listed
    .filter((p) => p.listed_at)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : 0));
  const half = dated.length >> 1;
  const splitModel = fitValueModel(dated.slice(0, half), shrinkK);
  const newer = dated.slice(half);
  const timeSplit = medianOf(newer.map((p) => absErr(splitModel, p)));
  const globalMedian = medianOf(listed.map((p) => Math.log10(p.mcap_usd! / p.tvl_usd)));
  const timeSplitBaseline = medianOf(
    newer.map((p) => Math.abs(Math.log10(p.mcap_usd! / p.tvl_usd) - globalMedian)),
  );

  // Walk-forward: nine expanding cutoffs (50%..90% of listing dates), test the next 5%.
  const runs: number[] = [];
  for (let ci = 0; ci < 9; ci++) {
    const cut = Math.floor(dated.length * (0.5 + ci * 0.05));
    const span = Math.max(5, Math.floor(dated.length * 0.05));
    const m = fitValueModel(dated.slice(0, cut), shrinkK);
    runs.push(medianOf(dated.slice(cut, Math.min(cut + span, dated.length)).map((p) => absErr(m, p))));
  }
  return {
    loo: medianOf(looErrors),
    timeSplit,
    timeSplitBaseline,
    walkForward: medianOf(runs),
    walkForwardRuns: runs,
    walkForwardCuts: 9,
  };
}

// ------------------------------------------------------------------ token odds

export interface OddsTable {
  /** Annual launch hazard by age band, shrunk toward the pooled hazard. */
  hazards: Record<string, number>;
  pooledHazard: number;
  /** Age-adjusted category factor per category (1 = average for its age mix). */
  categoryFactor: Map<string, number>;
  globalRate: number;
  asOf: string;
}

function ageInYears(asOf: string, p: SnapProtocol): number | null {
  if (!p.listed_at) return null;
  const day = 86400e3;
  return (Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${p.listed_at}T00:00:00Z`)) / (365.25 * day);
}

export function ageBandOf(asOf: string, p: SnapProtocol): string {
  const a = ageInYears(asOf, p);
  if (a === null) return 'unknown';
  if (a < 1) return '<1y';
  if (a < 2) return '1-2y';
  if (a < 4) return '2-4y';
  return '>=4y';
}

/**
 * Token odds: the chance a protocol that records no token today launches one in
 * the next 12 months, estimated from the peers' record. The annual hazard comes
 * from how the token-record rate rises with age; the category factor compares a
 * category's token rate with the rate its age mix alone would predict.
 */
export function buildOddsTable(all: SnapProtocol[], asOf: string): OddsTable {
  const bands = [
    { name: '<1y', mid: 0.5 },
    { name: '1-2y', mid: 1.5 },
    { name: '2-4y', mid: 3.0 },
    { name: '>=4y', mid: 4.5 },
  ];
  const rateIn = (group: SnapProtocol[]): number =>
    group.length === 0 ? 0 : group.filter(recordsToken).length / group.length;
  const bandRate: Record<string, number> = {};
  for (const b of bands) {
    bandRate[b.name] = rateIn(all.filter((p) => ageBandOf(asOf, p) === b.name));
  }
  const unknownRate = rateIn(all.filter((p) => ageBandOf(asOf, p) === 'unknown'));

  // Raw annual hazard between neighbouring band midpoints, then pooled, then shrunk.
  const rawHazard: Record<string, number> = {};
  for (let i = 0; i < bands.length - 1; i++) {
    const a = bands[i]!;
    const b = bands[i + 1]!;
    rawHazard[a.name] = ((bandRate[b.name]! - bandRate[a.name]!) / (1 - bandRate[a.name]!)) / (b.mid - a.mid);
  }
  rawHazard['>=4y'] = 0.05;
  let pooledNum = 0;
  let pooledDen = 0;
  for (let i = 0; i < bands.length - 1; i++) {
    const a = bands[i]!;
    const b = bands[i + 1]!;
    const still = all.filter((p) => ageBandOf(asOf, p) === a.name && !recordsToken(p)).length;
    const exposure = still * (b.mid - a.mid);
    pooledNum += rawHazard[a.name]! * exposure;
    pooledDen += exposure;
  }
  const pooledHazard = pooledDen === 0 ? 0.2 : pooledNum / pooledDen;
  const hazards: Record<string, number> = {};
  for (const b of bands) {
    const still = all.filter((p) => ageBandOf(asOf, p) === b.name && !recordsToken(p)).length;
    hazards[b.name] = (rawHazard[b.name]! * still + pooledHazard * 25) / (still + 25);
  }

  // Age-adjusted category factor: observed token rate vs the rate the age mix predicts.
  const categoryFactor = new Map<string, number>();
  const categories = [...new Set(all.map((p) => p.category ?? 'Unknown'))];
  for (const cat of categories) {
    const members = all.filter((p) => (p.category ?? 'Unknown') === cat);
    const observed = rateIn(members);
    let expected = 0;
    for (const p of members) {
      const band = ageBandOf(asOf, p);
      expected += band === 'unknown' ? unknownRate : bandRate[band]!;
    }
    expected /= members.length;
    const weight = members.length / (members.length + 15);
    categoryFactor.set(cat, clampNum(1 + weight * (observed / expected - 1), 0.4, 2.0));
  }
  return {
    hazards,
    pooledHazard,
    categoryFactor,
    globalRate: rateIn(all),
    asOf,
  };
}

/** 12-month launch odds for one protocol. */
export function launchOdds(table: OddsTable, p: SnapProtocol): number {
  const band = ageBandOf(table.asOf, p);
  const hazard = band === 'unknown' ? table.pooledHazard : table.hazards[band]!;
  const factor = table.categoryFactor.get(p.category ?? 'Unknown') ?? 1;
  return clampNum(hazard * factor, 0.02, 0.5);
}

// ------------------------------------------------------------------ farm economics

/** What one transaction costs on a chain, in whole dollars (estimates, stated as such). */
export const GAS_PER_TX: Record<string, number> = {
  Ethereum: 3.5,
  Solana: 0.02,
  Base: 0.08,
  Arbitrum: 0.15,
  Optimism: 0.1,
  BSC: 0.12,
  Binance: 0.12,
  Polygon: 0.05,
  Avalanche: 0.3,
  Tron: 0.5,
};
export const DEFAULT_GAS_PER_TX = 0.5;
/** Share of the implied value assumed to reach farmers if the token launches. */
export const FARM_POOL_SHARE = 0.1;

export interface FarmEconomics {
  poolUsd: number;
  farmers: number;
  farmerValueUsd: number;
  txCount: number;
  gasUsd: number;
  hours: number;
  /** Dollars per hour if the token launches inside the farming window. */
  conditionalPerHour: number;
  verdict: 'Farm' | 'Watch' | 'Skip';
  cheapestChains: string[];
}

export function farmEconomics(p: SnapProtocol, rawUsd: number, odds: number): FarmEconomics {
  const poolUsd = rawUsd * FARM_POOL_SHARE;
  // A bigger airdrop attracts more farmers, so the count grows with the square
  // root of the pool: the per-farmer share is pool / (30 * sqrt(pool)).
  const farmers = Math.round(clampNum(30 * Math.sqrt(poolUsd), 2000, 150000));
  const farmerValueUsd = poolUsd / farmers;
  const chainCount = Math.min(p.chains.length, 3);
  const hours = 8 + 2 * chainCount;
  const txCount = 6 + 2 * chainCount;
  const cheapestChains = [...p.chains]
    .sort((a, b) => (GAS_PER_TX[a] ?? DEFAULT_GAS_PER_TX) - (GAS_PER_TX[b] ?? DEFAULT_GAS_PER_TX))
    .slice(0, 3);
  const gasPerTx =
    cheapestChains.reduce((s, c) => s + (GAS_PER_TX[c] ?? DEFAULT_GAS_PER_TX), 0) / cheapestChains.length;
  const gasUsd = txCount * gasPerTx;
  const conditionalPerHour = (farmerValueUsd - gasUsd) / hours;
  const verdict =
    conditionalPerHour >= 4 && odds >= 0.2
      ? 'Farm'
      : conditionalPerHour >= 2 && odds >= 0.08
        ? 'Watch'
        : 'Skip';
  return { poolUsd, farmers, farmerValueUsd, txCount, gasUsd, hours, conditionalPerHour, verdict, cheapestChains };
}

// ------------------------------------------------------------------ farm steps

function money(n: number): string {
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}k`;
  return `$${n.toFixed(0)}`;
}

function coreAction(p: SnapProtocol): string {
  const chain = p.chains[0] ?? 'its main chain';
  const name = p.name;
  switch (p.category) {
    case 'Dexs':
      return `Swap a small amount into ${name}'s main pair on ${chain} and add liquidity in the pool the protocol routes most volume through; a $100-$500 position is enough to register as an active liquidity provider.`;
    case 'Lending':
      return `Deposit $100-$500 of collateral into ${name}'s lending market on ${chain} and borrow a small amount against it, then repay half; the borrow-repay cycle is what the protocol counts as use.`;
    case 'Yield':
    case 'Yield Aggregator':
      return `Deposit $100-$500 into ${name}'s highest-TVL vault on ${chain} and leave it earning for the full plan; top up once mid-way so the position shows steady use, not a single deposit.`;
    case 'RWA':
      return `Buy or mint a small position in ${name}'s tokenised asset on ${chain} ($100-$500) and hold it through the plan; RWA positions are scored on holding time, so do not flip it.`;
    case 'CDP':
    case 'CDP Manager':
      return `Open a collateralised position on ${name} with $100-$500 on ${chain}, mint a small amount of its stable asset, and keep the position healthy above the liquidation ratio.`;
    case 'Derivatives':
      return `Open a small perpetual position on ${name} with $50-$200 of margin on ${chain}, close it after a few days, and repeat once a month; keep leverage low so fees do not eat the position.`;
    case 'Restaking':
      return `Restake $100-$500 of assets through ${name} on ${chain} and keep the position staked for the whole plan; restaking rewards accrue to stakers who stay in.`;
    case 'Payments':
      return `Pay for something real through ${name} on ${chain} - a $20-$100 payment, repeated monthly; payment volume is the protocol's core metric.`;
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
      return `Deposit $100-$500 into ${name}'s highest-TVL vault on ${chain} and leave it allocated for the full plan; curator vaults reward depositors who stay through the whole period.`;
    case 'Basis Trading':
      return `Deposit $100-$500 into ${name}'s basis vault on ${chain}; the vault runs the basis trade for you, and deposits held longest are the ones airdrops usually reward.`;
    case 'Insurance':
      return `Buy a small cover policy on ${name} for a position you already hold ($50-$200 of cover on ${chain}); cover buyers are the protocol's real users.`;
    default:
      return `Use ${name}'s core action on ${chain} with $100-$500 - deposit, swap or stake, whichever the protocol's front page offers first - and repeat it weekly so the activity is steady, not a single burst.`;
  }
}

/** Five concrete steps per protocol; each is kept inside the gate's 20-600 chars. */
export function farmSteps(p: SnapProtocol, econ: FarmEconomics, odds: number): string[] {
  const tvl = money(p.tvl_usd);
  const growth = p.change_7d === null ? 'unreported' : `${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}%`;
  const steps = [
    `Create a fresh wallet for farming and connect it to ${p.name} on ${p.chains[0] ?? 'its main chain'}. The radar lists ${p.name} in ${p.category ?? 'an uncategorised group'} at ${tvl} TVL (7-day change ${growth}), and the snapshot records no token for it yet.`,
    coreAction(p),
    `Return weekly for 8-12 weeks: repeat the core action, keep a small position open between visits, and keep a note of each transaction. The plan assumes ${econ.hours} hours of your time in total.`,
    `Budget about $${econ.gasUsd.toFixed(2)} in gas for ${econ.txCount} transactions on ${econ.cheapestChains.join(', ')}; if the token launches, a farmer's share is about $${econ.farmerValueUsd.toFixed(0)} - about $${econ.conditionalPerHour.toFixed(2)}/hour over ${econ.hours} hours - so the verdict is ${econ.verdict}.`,
    `If the token launches, claim within the first week and sell half at first listing; if nothing has launched in 12 months, stop - the 12-month odds were ${odds.toFixed(2)} and the hours are better spent on the next protocol. Never deposit more than you can afford to lose.`,
  ];
  for (const s of steps) {
    if (s.trim().length < 20 || s.trim().length > 600) {
      throw new Error(`farm steps: step out of 20-600 chars for ${p.slug}: ${s.length} chars`);
    }
  }
  return steps;
}

// ------------------------------------------------------------------ board assembly

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_years: number | null;
  raw_implied_usd: number;
  odds_12m: number;
  value_low_usd: number;
  value_high_usd: number;
  farmer_value_usd: number;
  gas_usd: number;
  hours: number;
  per_hour_usd: number;
  verdict: 'Farm' | 'Watch' | 'Skip';
  watchlist: boolean;
}

export interface BoardMeta {
  asOf: string;
  source: string;
  floorUsd: number;
  protocolCount: number;
  watchlistSize: number;
  rowCount: number;
  coverage: string;
  model: { intercept: number; slope: number; trainCount: number; shrinkK: number; categoryCount: number };
  validation: Validation;
  odds: {
    hazards: Record<string, number>;
    pooledHazard: number;
    globalRate: number;
    /** Age-adjusted launch-rate factor per category (1 = average for its age mix). */
    categoryFactor: Record<string, number>;
  };
  rangeFactor: number;
  farm: { poolShare: number; farmerK: number; verdictRule: string };
  verdictCounts: { Farm: number; Watch: number; Skip: number };
}

const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const EXCHANGE_NAMES = ['binance', 'coinbase', 'bybit', 'kraken', 'bitget', 'okx', 'bitfinex', 'gemini'];
const VERSION_TAIL = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/**
 * A protocol belongs on the board when the snapshot itself cannot disqualify it:
 * it records no token, is not a wrapped/staked/bridged product on the visible
 * fields, and carries no version marker. The house watchlist is the floor; the
 * board also takes the protocols the list leaves out, as the field guide allows.
 */
export function boardEligible(p: SnapProtocol): boolean {
  if (recordsToken(p)) return false;
  if (EXCLUDED_CATEGORIES.has(p.category ?? '')) return false;
  if (VERSION_TAIL.test(p.name)) return false;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return false;
  if (EXCHANGE_NAMES.includes(p.name.split(/\s+/)[0]!.toLowerCase())) return false;
  return true;
}

export function buildBoard(snapshot: Snapshot): { rows: BoardRow[]; meta: BoardMeta } {
  const mcapSet = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0);
  const model = fitValueModel(mcapSet, 20);
  const validation = validateValueModel(mcapSet, 20);
  const oddsTable = buildOddsTable(snapshot.protocols, snapshot.as_of);
  const rangeFactor = Math.pow(10, validation.walkForward);

  const members = snapshot.protocols.filter(
    (p) => snapshot.watchlist.includes(p.slug) || boardEligible(p),
  );
  const rows: BoardRow[] = members.map((p) => {
    const raw = rawImpliedUsd(model, p);
    const odds = launchOdds(oddsTable, p);
    const ev = raw * odds;
    const econ = farmEconomics(p, raw, odds);
    return {
      slug: p.slug,
      name: p.name,
      rank: 0,
      implied_value_usd: Math.max(1, Math.round(ev)),
      farm_steps: farmSteps(p, econ, odds),
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_years: ageInYears(snapshot.as_of, p),
      raw_implied_usd: Math.max(1, Math.round(raw)),
      odds_12m: Math.round(odds * 10000) / 10000,
      value_low_usd: Math.max(1, Math.round(ev / rangeFactor)),
      value_high_usd: Math.max(1, Math.round(ev * rangeFactor)),
      farmer_value_usd: Math.round(econ.farmerValueUsd * 100) / 100,
      gas_usd: Math.round(econ.gasUsd * 100) / 100,
      hours: econ.hours,
      per_hour_usd: Math.round(econ.conditionalPerHour * 100) / 100,
      verdict: econ.verdict,
      watchlist: snapshot.watchlist.includes(p.slug),
    };
  });
  // Rank by expected value; ties break by raw value, then slug, so the order is total.
  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
    if (b.raw_implied_usd !== a.raw_implied_usd) return b.raw_implied_usd - a.raw_implied_usd;
    return a.slug < b.slug ? -1 : 1;
  });
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });

  const verdictCounts = { Farm: 0, Watch: 0, Skip: 0 };
  for (const r of rows) verdictCounts[r.verdict]++;
  const meta: BoardMeta = {
    asOf: snapshot.as_of,
    source: snapshot.source,
    floorUsd: snapshot.floor_usd,
    protocolCount: snapshot.protocols.length,
    watchlistSize: snapshot.watchlist.length,
    rowCount: rows.length,
    coverage: `${snapshot.watchlist.filter((s) => rows.some((r) => r.slug === s)).length}/${snapshot.watchlist.length}`,
    model: {
      intercept: model.intercept,
      slope: model.slope,
      trainCount: model.trainCount,
      shrinkK: model.shrinkK,
      categoryCount: model.categoryShift.size,
    },
    validation,
    odds: {
      hazards: oddsTable.hazards,
      pooledHazard: oddsTable.pooledHazard,
      globalRate: oddsTable.globalRate,
      categoryFactor: Object.fromEntries([...oddsTable.categoryFactor.entries()].sort()),
    },
    rangeFactor,
    farm: {
      poolShare: FARM_POOL_SHARE,
      farmerK: 30,
      verdictRule: 'Farm when the launch payoff is at least $4/hour and the 12-month odds are at least 0.20; Watch when at least $2/hour and odds at least 0.08; otherwise Skip.',
    },
    verdictCounts,
  };
  return { rows, meta };
}

/** The gate, checked by the program itself before it writes anything. */
export function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `board holds ${rows.length} rows, the gate wants 100-4000`;
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.slug)) return `duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (!snapshot.protocols.some((p) => p.slug === r.slug)) return `invented slug ${r.slug}`;
    if (!r.name) return `empty name for ${r.slug}`;
    if (!Number.isInteger(r.rank) || r.rank < 1) return `bad rank for ${r.slug}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 1e14) {
      return `bad implied value for ${r.slug}`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `bad farm step count for ${r.slug}`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `farm step out of 20-600 chars for ${r.slug}`;
    }
  }
  const byRank = [...rows].sort((a, b) => a.rank - b.rank);
  for (let i = 0; i < byRank.length; i++) {
    if (byRank[i]!.rank !== i + 1) return `ranks are not exactly 1..N`;
    if (i > 0 && byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) {
      return `implied value rises at rank ${byRank[i]!.rank}`;
    }
  }
  if (byRank.length > 1 && byRank.every((r) => r.implied_value_usd === byRank[0]!.implied_value_usd)) {
    return 'all implied values are the same';
  }
  for (const s of snapshot.watchlist) {
    if (!seen.has(s)) return `watchlist slug ${s} missing from the board`;
  }
  return null;
}

/** The dashboard's data file: the same rows the board holds, plus the method's numbers. */
export function dataScript(meta: BoardMeta, rows: BoardRow[]): string {
  const payload = { meta, rows };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}
