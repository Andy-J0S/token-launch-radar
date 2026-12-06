// Token radar model: one sealed snapshot in, one ranked board out.
//
// The board ranks every protocol that records no token and is not
// a centralised exchange, a versioned pool, or a wrapped, staked
// or bridged product of a token that already trades. The snapshot's
// 40-protocol watchlist is the floor, never the ceiling: pre-token
// protocols below the $50M floor are ranked too, so the board is
// the whole rankable pre-token universe the snapshot can rank.
//
// Implied value is fitted from the snapshot itself, in every run:
//
//   traded value = market cap, the snapshot's only traded-value field
//   log10(traded) = intercept + slope * log10(TVL), fitted by least
//     squares on live-token protocols, after cleaning (see cleanComps)
//   curve(TVL) = 10 ^ (intercept + slope * log10(TVL))
//   growth     = the 7-day TVL rate, clamped to +/-30% a week, run
//     forward two weeks, then read through the curve's slope, so a
//     fast-growing protocol is worth more only as its TVL would be
//   seasoning  = 0.80 rising to 1.00 over the first 3 years listed,
//     because a protocol that has run longer with no token is read
//     as more seasoned, never as closer to a launch date
//   implied    = curve(TVL) * growth * seasoning
//   expected   = implied * launch odds, where launch odds are the
//     empirical share of protocols in the same category and age
//     bucket that already record a token, shrunk toward the global
//     share so small buckets do not claim 0% or 100%
//
// No protocol name is ever special-cased. The same function scores
// every row, and the dashboard shows the fitted intercept, slope and
// the out-of-sample validation numbers, so the model can be checked.

export interface SnapshotProtocol {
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
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface CurveFit {
  intercept: number;
  slope: number;
  comps: number;
}

export interface ValidationResult {
  n: number;
  median_miss_x: number;
  within_3x_pct: number;
}

export interface Validation {
  five_fold: ValidationResult;
  leave_one_out: ValidationResult;
  time_split: ValidationResult;
}

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  implied_value_usd: number;
  expected_value_usd: number;
  launch_odds: number;
  growth_multiplier: number;
  seasoning_multiplier: number;
  capital_usd: number;
  gas_usd: number;
  farmer_gross_usd: number;
  net_usd: number;
  verdict: 'FARM' | 'THIN' | 'SKIP';
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  implied_value_usd: number;
  expected_value_usd: number;
  launch_odds: number;
  growth_multiplier: number;
  seasoning_multiplier: number;
  capital_usd: number;
  gas_usd: number;
  farmer_gross_usd: number;
  net_usd: number;
  verdict: 'FARM' | 'THIN' | 'SKIP';
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  intercept: number;
  slope: number;
  comps: number;
  validation: Validation;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  verdicts: { FARM: number; THIN: number; SKIP: number };
  rows: RadarRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

export const MODEL_VERSION = 'comps-loglog-1';
const DAY_MS = 86_400_000;
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const SET_ASIDE_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
// Categories set aside from the ranked board. Bridges move another
// token across chains, so they are not a launch of their own; a
// centralised exchange is not one either. Liquid-staking protocols
// are ranked: they are protocols in their own right, and the token
// they may issue is a governance token, not the staked asset itself.
const RANK_EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'CEX']);
// Airdrop economics, stated in the dashboard: the airdrop pool is
// 10% of the expected value, and one farmer's share of that pool is
// 1 in 2000, so the farmer's gross is expected * 0.10 / 2000.
const AIRDROP_POOL_SHARE = 0.1;
const FARMER_SHARE_OF_POOL = 1 / 2000;
const FARM_NET_USD = 150;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

function ageBucket(age: number | null): string {
  if (age === null) return 'unknown';
  if (age < 365) return '<1y';
  if (age < 730) return '1-2y';
  if (age < 1095) return '2-3y';
  return '3y+';
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** A name that carries a whole word wrapped, staked or staking. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
/** A name that begins with an exchange's name. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

/**
 * Whether a protocol is one the board may rank: pre-token, and not
 * a wrapped, staked or bridged product of a token that already
 * trades, not a centralised exchange, and not a versioned pool.
 * This is the watchlist's own exclusion rule, applied to every
 * row, so a wrapped product can never top the board as a launch.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && RANK_EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/** Live-token protocols clean enough to fit the curve on. */
export function cleanComps(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => {
    if (isPreToken(p)) return false;
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) return false;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (ratio < 0.002 || ratio > 50) return false;
    if (p.category !== null && SET_ASIDE_CATEGORIES.has(p.category)) return false;
    if (VERSIONED.test(p.name)) return false;
    return true;
  });
}

/** Least-squares fit of log10(traded value) on log10(TVL). */
export function fitCurve(points: SnapshotProtocol[]): CurveFit {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const p of points) {
    if (p.mcap_usd === null) continue;
    xs.push(Math.log10(p.tvl_usd));
    ys.push(Math.log10(p.mcap_usd));
  }
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i]! - mx) * (ys[i]! - my);
    den += (xs[i]! - mx) * (xs[i]! - mx);
  }
  const slope = den === 0 ? 0 : num / den;
  return { intercept: my - slope * mx, slope, comps: n };
}

function curveValue(fit: CurveFit, tvl: number): number {
  return Math.pow(10, fit.intercept + fit.slope * Math.log10(Math.max(1, tvl)));
}

/** Growth multiplier: the clamped 7-day rate, run forward two weeks, read through the curve slope. */
export function growthMultiplier(change7d: number | null, slope: number): number {
  const weekly = Math.min(0.3, Math.max(-0.3, finite(change7d, 0) / 100));
  const twoWeek = Math.pow(1 + weekly, 2);
  return Math.pow(twoWeek, slope);
}

export function seasoningMultiplier(age: number | null): number {
  const days = age ?? 365;
  return 0.8 + 0.2 * (Math.min(Math.max(days, 0), 1095) / 1095);
}

/** Empirical launch odds by category and age bucket, shrunk toward the global live share. */
export function launchOdds(snapshot: Snapshot, category: string | null, age: number | null): number {
  const globalLive = snapshot.protocols.filter((p) => !isPreToken(p)).length;
  const global = snapshot.protocols.length === 0 ? 0.5 : globalLive / snapshot.protocols.length;
  const bucket = ageBucket(age);
  const key = `${category ?? 'Other'}|${bucket}`;
  let total = 0;
  let live = 0;
  for (const p of snapshot.protocols) {
    if (`${p.category ?? 'Other'}|${ageBucket(ageDays(snapshot.as_of, p.listed_at))}` !== key) continue;
    total++;
    if (!isPreToken(p)) live++;
  }
  const prior = 5;
  return (live + prior * global) / (total + prior);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function missStats(fit: CurveFit, test: SnapshotProtocol[]): ValidationResult {
  const misses: number[] = [];
  for (const p of test) {
    if (p.mcap_usd === null) continue;
    const pred = curveValue(fit, p.tvl_usd);
    misses.push(Math.pow(10, Math.abs(Math.log10(pred) - Math.log10(p.mcap_usd))));
  }
  if (misses.length === 0) return { n: 0, median_miss_x: 0, within_3x_pct: 0 };
  const within = misses.filter((m) => m <= 3).length;
  return { n: misses.length, median_miss_x: Math.round(median(misses) * 100) / 100, within_3x_pct: Math.round((within / misses.length) * 100) };
}

/** Out-of-sample validation of the comps curve, all deterministic. */
export function validateCurve(snapshot: Snapshot, comps: SnapshotProtocol[]): Validation {
  const ordered = [...comps].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  // 5-fold: fold is the sorted position mod 5.
  const foldMisses: number[] = [];
  let foldWithin = 0;
  let foldN = 0;
  for (let fold = 0; fold < 5; fold++) {
    const train = ordered.filter((_, i) => i % 5 !== fold);
    const test = ordered.filter((_, i) => i % 5 === fold);
    const fit = fitCurve(train);
    for (const p of test) {
      if (p.mcap_usd === null) continue;
      const miss = Math.pow(10, Math.abs(Math.log10(curveValue(fit, p.tvl_usd)) - Math.log10(p.mcap_usd)));
      foldMisses.push(miss);
      foldN++;
      if (miss <= 3) foldWithin++;
    }
  }
  const fiveFold: ValidationResult = {
    n: foldN,
    median_miss_x: Math.round(median(foldMisses) * 100) / 100,
    within_3x_pct: foldN === 0 ? 0 : Math.round((foldWithin / foldN) * 100),
  };
  // Leave-one-out: every protocol is predicted by a curve fitted without it.
  const looMisses: number[] = [];
  let looWithin = 0;
  for (let i = 0; i < ordered.length; i++) {
    const train = ordered.filter((_, j) => j !== i);
    const fit = fitCurve(train);
    const p = ordered[i]!;
    if (p.mcap_usd === null) continue;
    const miss = Math.pow(10, Math.abs(Math.log10(curveValue(fit, p.tvl_usd)) - Math.log10(p.mcap_usd)));
    looMisses.push(miss);
    if (miss <= 3) looWithin++;
  }
  const leaveOneOut: ValidationResult = {
    n: looMisses.length,
    median_miss_x: Math.round(median(looMisses) * 100) / 100,
    within_3x_pct: looMisses.length === 0 ? 0 : Math.round((looWithin / looMisses.length) * 100),
  };
  // Time-split: fit on protocols listed before 2024, test on those listed in 2024 or later.
  const train = ordered.filter((p) => p.listed_at !== null && p.listed_at < '2024-01-01');
  const test = ordered.filter((p) => p.listed_at !== null && p.listed_at >= '2024-01-01');
  const timeSplit = missStats(fitCurve(train), test);
  return { five_fold: fiveFold, leave_one_out: leaveOneOut, time_split: timeSplit };
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

function gasFor(chain: string): number {
  if (chain === 'Ethereum') return 12;
  if (chain === 'Solana') return 1;
  if (chain === 'Arbitrum' || chain === 'Base' || chain === 'Optimism' || chain === 'Polygon') return 3;
  return 4;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function mainAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and leave the supply open.`;
  if (c.includes('dex') || c.includes('leveraged farm')) return `Add $${capital} of liquidity to ${name}'s largest pool on ${chain} and leave the position open.`;
  if (c.includes('yield') || c.includes('aggregator')) return `Deposit $${capital} of USDC into ${name}'s main yield vault on ${chain} and hold the vault shares.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name}, then use the bridged funds inside its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain asset through ${name} on ${chain} and keep the staking receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedged position.`;
  if (c.includes('prediction')) return `Fund ${name} with $${capital} and take one position in an active market.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} allocation vault on ${chain} and hold the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and leave the position open.`;
}

function secondAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp')) return `Borrow a small amount against the supply on ${name}, then repay it in the same week.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('aggregator')) return `Swap a small amount through ${name} on ${chain} so the wallet shows a second kind of activity.`;
  if (c.includes('bridge')) return `Bridge a second, smaller amount back through ${name} to show two-way use.`;
  if (c.includes('staking') || c.includes('restak')) return `Delegate a second small stake through ${name} from a separate wallet position.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Close the hedge on ${name} and open one fresh small position the following week.`;
  return `Use ${name}'s second feature on ${chain} once, with $${Math.max(10, Math.round(capital / 5))} of capital.`;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and
 * a time, derived from the protocol's own category, chain, TVL and
 * age. No name is special-cased.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, capital: number, gas: number): FarmStep[] {
  const chain = chainOf(p);
  const hold = holdDaysFor(age);
  return [
    {
      text: 'Open a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline on paper.',
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: mainAction(p, capital, chain),
      cost: `$${capital} of capital and about $${gas} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: secondAction(p, capital, chain),
      cost: `about $${Math.max(2, Math.round(gas / 2))} of gas`,
      time: '10 minutes',
    },
    {
      text: 'Do one qualifying action each week, such as a deposit, a borrow, a swap or a vote, and keep the receipts.',
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.",
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: 'Write the wallet, the dates and every transaction in a farm log, then compare the realised cost with the plan before you repeat it.',
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

export interface ScoredRow {
  p: SnapshotProtocol;
  age: number | null;
  implied: number;
  expected: number;
  odds: number;
  growthMult: number;
  seasoningMult: number;
  capital: number;
  gas: number;
  gross: number;
  net: number;
  verdict: 'FARM' | 'THIN' | 'SKIP';
}

export function scoreProtocol(snapshot: Snapshot, fit: CurveFit, p: SnapshotProtocol): ScoredRow {
  const age = ageDays(snapshot.as_of, p.listed_at);
  const growthMult = growthMultiplier(p.change_7d, fit.slope);
  const seasoningMult = seasoningMultiplier(age);
  const implied = Math.max(1, Math.round(curveValue(fit, p.tvl_usd) * growthMult * seasoningMult));
  const odds = launchOdds(snapshot, p.category, age);
  const expected = Math.max(1, Math.round(implied * odds));
  const capital = capitalFor(p);
  const gas = gasFor(chainOf(p));
  const gross = Math.round(expected * AIRDROP_POOL_SHARE * FARMER_SHARE_OF_POOL * 100) / 100;
  const net = Math.round((gross - capital - gas) * 100) / 100;
  const verdict = net >= FARM_NET_USD ? 'FARM' : net >= 0 ? 'THIN' : 'SKIP';
  return { p, age, implied, expected, odds, growthMult, seasoningMult, capital, gas, gross, net, verdict };
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const fit = fitCurve(cleanComps(snapshot));
  const watch = new Set(snapshot.watchlist);
  const scored = snapshot.protocols
    .filter((p) => isRankable(p))
    .map((p) => scoreProtocol(snapshot, fit, p));
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.age,
    watchlist: watch.has(s.p.slug),
    implied_value_usd: s.implied,
    expected_value_usd: s.expected,
    launch_odds: Math.round(s.odds * 10000) / 10000,
    growth_multiplier: s.growthMult,
    seasoning_multiplier: s.seasoningMult,
    capital_usd: s.capital,
    gas_usd: s.gas,
    farmer_gross_usd: s.gross,
    net_usd: s.net,
    verdict: s.verdict,
    farm_steps: farmSteps(s.p, s.age, s.capital, s.gas).map(stepText),
  }));
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const comps = cleanComps(snapshot);
  const fit = fitCurve(comps);
  const validation = validateCurve(snapshot, comps);
  const board = buildBoard(snapshot);
  const live = liveRows(snapshot);
  const liveCount = snapshot.protocols.filter((p) => p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null).length;
  const early = board.filter((r) => !r.watchlist).length;
  const verdicts = { FARM: 0, THIN: 0, SKIP: 0 };
  for (const r of board) verdicts[r.verdict]++;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    intercept: fit.intercept,
    slope: fit.slope,
    comps: fit.comps,
    validation,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: liveCount,
    verdicts,
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      listed_at: r.listed_at,
      age_days: r.age_days,
      watchlist: r.watchlist,
      implied_value_usd: r.implied_value_usd,
      expected_value_usd: r.expected_value_usd,
      launch_odds: r.launch_odds,
      growth_multiplier: r.growth_multiplier,
      seasoning_multiplier: r.seasoning_multiplier,
      capital_usd: r.capital_usd,
      gas_usd: r.gas_usd,
      farmer_gross_usd: r.farmer_gross_usd,
      net_usd: r.net_usd,
      verdict: r.verdict,
    })),
    live,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value`;
  }
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (!Number.isSafeInteger(r.expected_value_usd) || r.expected_value_usd <= 0) return `${r.slug} has expected value ${r.expected_value_usd}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
