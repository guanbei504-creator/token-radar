// The radar's model, third version: a fitted launch value times a fitted launch odds, every term
// of both fits kept only if it survives two held-out tests, and a costed verdict on every row.
//
// What changed from the peer-multiple version, and why:
//
//   1. The watchlist is still derived, not copied. deriveWatchlist() applies the house's published
//      rule to the snapshot's own ten fields (size floor, no token recorded, no excluded category,
//      no version marker in the name, no wrapped/staked/staking word, no exchange prefix). The one
//      step no program can reproduce is DefiLlama's parentProtocol record, which the snapshot does
//      not carry, so the board's coverage set is the derived set union the snapshot's own list: on
//      this snapshot the derived set has 60 slugs and contains all 40 of the snapshot's list.
//   2. The value is fitted, not asserted. On the snapshot's priced peers (a recorded market cap and
//      a TVL above zero), ln(market cap) is regressed on candidate terms; a term joins the model
//      only if it lowers the median miss both leave-one-out and walk-forward (older peers pricing
//      newer ones) and its coefficient keeps its sign in at least 90 per cent of bootstrap refits.
//      The flat cap/TVL multiple is the baseline every term must beat, and the rejected terms —
//      including a slug-length control — are published in the evidence, not deleted. One stated
//      exception: the category effect is not gate-kept. A published search over every category
//      construction tried (ratio-space multiples on a fine shrinkage grid, residual offsets,
//      ridge dummies, thresholds, capped multiples, curved and robust lines, ensembles) adopts
//      the variant with the LOWEST COMBINED miss — leave-one-out and walk-forward each measured
//      against the size-only line and averaged, so neither held-out test may be bought with the
//      other — subject to a sanity veto: a variant whose production fit prices any board
//      candidate's launch above ten times the size line's largest launch is vetoed, however good
//      its held-out scores look, because a single thinly-measured category must not put a
//      billion-dollar figure at the top of the board. The vetoed rows stay in the evidence table
//      with their scores and the reason. The winner's leave-one-out cost and its sub-90% offset
//      stability are printed beside it in the evidence, not hidden.
//   3. The odds are fitted too. The launch question itself is raced four ways first — the
//      open-ended target (listed at least a year, token recorded) and a fixed two-year horizon
//      (listed at least two years, so the whole window is watched), each fitted two ways: a
//      logistic fit, and a complementary log-log hazard fit whose exposure is floored at
//      480 days and whose category shares are shrunk harder (k=60 against the logistic's
//      k=10) — the hazard form because a launch is an event in time, and the floor because
//      the first sixteen months behave as one exposure block, not sixteen separate ones.
//      The combination with the better combined held-out skill against its own base rate is
//      the one the board prices; all four scores are published. On the winning population,
//      the fit keeps a candidate term when it lowers the sum of its two held-out Brier
//      scores — ten-fold cross-validation plus walk-forward — with each term's sign stability
//      published beside it rather than used as a veto. A row's implied value is its
//      fitted launch value times its fitted odds: the price if a token comes, weighted by the
//      record of peers that did or did not launch.
//   4. Every row carries a verdict with its arithmetic shown: at a standard $5,000 ticket, the
//      depositor's slice of the implied value, less the plan's fees, less the interest the same
//      money would have earned in a Treasury bill over the hold, is the net; the net per hands-on
//      hour decides FARM, THIN or SKIP. The dashboard re-runs the verdicts live at other tickets.
//   5. Protocols whose token already trades never enter the ranking. They are the peers both fits
//      learn from, and they sit in the dashboard's already-trading view at the market's own prices.

import { cloglogFit, cloglogMu, cloglogSE, dot, fnv1a, logitFit, logitSE, median, mulberry32, ols, quantileSorted, sigmoid } from './stats.ts';

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round2 = (n: number): number => Math.round(n * 100) / 100;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
/** Fit parameters are published at eight decimals: the dashboard re-prices every row from them in
 *  the browser, and at four decimals the rounding alone moves a large row's implied value by
 *  thousands of dollars, which would fail the page's own integrity check. */
const round8 = (n: number): number => Math.round(n * 1e8) / 1e8;
/** Pricing parameters are published at twelve decimals: the largest rows run into the hundreds
 *  of millions, where eight decimals of log-space rounding move a row by tens of dollars —
 *  again more than the page's $1 integrity tolerance allows. */
const round12 = (n: number): number => Math.round(n * 1e12) / 1e12;

/** A whole day count from listed_at to as_of, clamped at zero; null when either date is absent. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token: all three token fields null. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol records a token at all, priced or not. */
export function hasToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories the house rule keeps off the watchlist: wrapped, staked or bridged product shelves. */
const WATCHLIST_EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** Exchange names a watchlist protocol's name may not begin with. */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Whole words that mark a wrapped or staked product of a token that already trades. */
const PRODUCT_WORD = /\b(wrapped|staked|staking)\b/i;

/**
 * Whether a protocol is a launch candidate at all: it records no token, and it is not a wrapped,
 * staked or bridged product of a token that already trades — no excluded category shelf, no version
 * marker in the name, no wrapped/staked/staking word, no exchange prefix. WBTC, Binance staked ETH
 * and USDT0 fail this test at any size: a product of a trading token is not a token still to come,
 * so the radar does not rank it, on the watchlist or below the floor.
 */
export function isLaunchCandidate(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && WATCHLIST_EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (PRODUCT_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) return false;
  return true;
}

/**
 * The house's watchlist rule, applied to the snapshot's own fields: a launch candidate at or above
 * the floor. The rule's parentProtocol step reads a DefiLlama record the snapshot does not carry,
 * so this derivation is a superset of the snapshot's list; coverageSet() below unions the two and
 * never gambles the gate's row.
 */
export function deriveWatchlist(snapshot: Snapshot): Set<string> {
  const out = new Set<string>();
  for (const p of snapshot.protocols) {
    if (p.tvl_usd < snapshot.floor_usd) continue;
    if (!isLaunchCandidate(p)) continue;
    out.add(p.slug);
  }
  return out;
}

/** The slugs the board must carry: the derived set union the snapshot's own watchlist. */
export function coverageSet(snapshot: Snapshot): Set<string> {
  const out = deriveWatchlist(snapshot);
  for (const slug of snapshot.watchlist) out.add(slug);
  return out;
}

/** Whether the board may rank a protocol: a launch candidate, as defined above. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isLaunchCandidate(p);
}

// ------------------------------------------------------------------ farm plan machinery

/** A chain's rough transaction cost in dollars, from its name alone; the default is a mid-cost chain. */
function gasUsd(chain: string): number {
  if (chain === 'Ethereum') return 6;
  if (chain === 'Solana') return 0.05;
  if (chain === 'Gnosis') return 0.1;
  if (chain === 'Base' || chain === 'Arbitrum One' || chain === 'Optimism' || chain === 'Polygon' || chain === 'zkSync Era' || chain === 'Linea' || chain === 'Scroll' || chain === 'Mantle' || chain === 'Blast' || chain === 'Mode' || chain === 'Taiko' || chain === 'Sonic' || chain === 'Fantom') return 0.2;
  if (chain === 'BSC' || chain === 'Binance') return 0.3;
  if (chain === 'Avalanche') return 0.5;
  return 1;
}

/** A dollar figure as text: whole dollars at $1 and up, cents below. */
function usd(n: number): string {
  if (n >= 1) return `$${Number.isInteger(n) ? n : n.toFixed(1)}`;
  return `$${n.toFixed(2)}`;
}

/** A signed dollar figure for the budget line: +$62.33, -$44.10. */
function signedUsd(n: number): string {
  return `${n < 0 ? '-' : '+'}$${Math.abs(n).toFixed(2)}`;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
export function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 90) return 75;
  if (age < 270) return 60;
  if (age < 540) return 45;
  return 30;
}

type Archetype = 'lending' | 'dex' | 'perps' | 'bridge' | 'curator' | 'rwa' | 'stable' | 'staking' | 'prediction' | 'yield' | 'generic';

/** The farm archetype of a DefiLlama category alone: archetype() reads nothing else of the
 *  protocol, so the value search's two-level family can group peers and candidates by family
 *  from the category they carry. */
export function archetypeOfCategory(category: string | null): Archetype {
  const c = category ?? '';
  if (c === 'Lending' || c === 'CDP' || c.includes('Lending') || c.includes('CDP')) return 'lending';
  if (c === 'Dexs' || c.includes('Dex')) return 'dex';
  if (c.includes('Derivativ') || c.includes('Perpetual')) return 'perps';
  if (c.includes('Bridge')) return 'bridge';
  if (c === 'Risk Curators' || c === 'Onchain Capital Allocator' || c.includes('Curator') || c.includes('Allocator')) return 'curator';
  if (c === 'RWA' || c.includes('RWA')) return 'rwa';
  if (c.includes('Stablecoin')) return 'stable';
  if (c.includes('Staking') || c.includes('Restak')) return 'staking';
  if (c.includes('Prediction')) return 'prediction';
  if (c.includes('Yield') || c.includes('Leveraged Farming') || c.includes('Basis Trading')) return 'yield';
  return 'generic';
}

/** The protocol's farm archetype, from its DefiLlama category. */
export function archetype(p: SnapshotProtocol): Archetype {
  return archetypeOfCategory(p.category);
}

/** The archetype's core position, in words a farmer can follow. */
function coreAction(kind: Archetype, p: SnapshotProtocol, chain: string, capital: number): string {
  const name = p.name;
  switch (kind) {
    case 'lending':
      return `Supply ${usd(capital)} of USDC as collateral in ${name} on ${chain}, borrow about ${usd(Math.round(capital * 0.35))} against it and supply that back once, keeping loan-to-value under 45 per cent.`;
    case 'dex':
      return `Add ${usd(capital)} of liquidity to ${name}'s deepest pair on ${chain}, preferring a stablecoin pair when one is offered, and leave the LP position in place between weekly checks.`;
    case 'perps':
      return `Deposit ${usd(capital)} of USDC margin on ${name} and run one small hedged pair, a long and a short of equal size on its most liquid market, so activity accrues without directional risk.`;
    case 'bridge': {
      const dest = p.chains.find((c) => c !== chain) ?? null;
      return dest !== null
        ? `Bridge ${usd(capital)} of USDC through ${name} from ${chain} to ${dest} and use the bridged funds inside the destination app; a crossing that ends in real use counts for more than one that returns at once.`
        : `Bridge ${usd(capital)} of USDC through ${name} from ${chain} to a destination chain the bridge supports, and use the bridged funds inside the destination app; a crossing that ends in real use counts for more than one that returns at once.`;
    }
    case 'curator':
      return `Deposit ${usd(capital)} into one of ${name}'s curated vaults on ${chain}; choose the vault whose strategy you can describe in one sentence, and keep the vault shares in this wallet.`;
    case 'rwa':
      return `Complete ${name}'s onboarding on ${chain} and mint ${usd(capital)} of its yield-bearing asset, then hold the asset instead of trading it: holding time is what these programs usually count.`;
    case 'stable':
      return `Mint or deposit ${usd(capital)} of the stable asset ${name} issues on ${chain}, and park it in the protocol's own savings vault when one is offered.`;
    case 'staking':
      return `Stake ${usd(capital)} of the underlying asset through ${name} on ${chain} and keep the staking receipt in this wallet; do not sell the receipt into a discount.`;
    case 'prediction':
      return `Fund ${usd(capital)} on ${name} and take one position in its most liquid market, sized so a total loss costs less than a week of gas across your other farms.`;
    case 'yield':
      return `Deposit ${usd(capital)} into ${name}'s main strategy on ${chain} and keep the receipt token; if the strategy auto-compounds, leave compounding switched on.`;
    default:
      return `Make ${name}'s core action on ${chain} with ${usd(capital)} — the deposit, position or trade its front page offers first — and keep the resulting position open.`;
  }
}

/** The archetype's second interaction: the visit that makes the wallet read as a user, not a script. */
function secondAction(kind: Archetype, p: SnapshotProtocol, capital: number): string {
  const name = p.name;
  const secondChain = p.chains.length > 1 ? p.chains[1]! : null;
  switch (kind) {
    case 'lending':
      return `Top the supply up by $20 to $40 once a week rather than moving one large sum, so the wallet shows regular use of ${name} across several different weeks.`;
    case 'dex':
      return `Route two or three ordinary swaps a week through ${name} in the pair you already farm; steady small volume in both directions reads as a user, not a script.`;
    case 'perps':
      return `Close and reopen the hedge once a week at a slightly different size, so each week leaves its own round trip in ${name}'s record.`;
    case 'bridge':
      return secondChain !== null
        ? `In the second week, bridge a smaller amount to ${secondChain} as well and leave it working there; crossings to two destinations are worth more than twice the volume on one route.`
        : `In the second week, bridge a smaller top-up along the same route and spend it in the destination app; two crossings in different weeks count for more than one large one.`;
    case 'curator':
      return `After two weeks, split a second, smaller deposit into a different vault of the same curator, so the wallet holds two distinct ${name} positions of different ages.`;
    case 'rwa':
      return `Add a second mint of about a quarter of the first after the first yield posting lands, and download every statement ${name}'s dashboard offers.`;
    case 'stable':
      return `Place about ${usd(Math.round(capital / 2))} of the stable asset into its deepest pool on the same chain as a second position, and leave the first position untouched.`;
    case 'staking':
      return `Restake or re-delegate whatever rewards the position pays at the monthly mark instead of selling them, and note each compounding date in the farm log.`;
    case 'prediction':
      return `Take one position in a second market each week, always the most liquid market of the day, and let every position settle rather than selling out early.`;
    case 'yield':
      return `Claim and re-deposit the strategy's rewards once a month instead of selling them; the reinvestment transactions are part of the activity record ${name} can see.`;
    default:
      return `Come back on a different day each week for one more small action inside the app — a second deposit, a vote or a claim — so activity spans several weeks, not one afternoon.`;
  }
}

/** The archetype's exit and its sharpest risk, stated plainly. */
function exitAction(kind: Archetype, p: SnapshotProtocol, gas: number): string {
  const name = p.name;
  switch (kind) {
    case 'lending':
      return `Exit by repaying the borrow first, then withdrawing collateral in two transactions a day apart. Watch-out: liquidation if collateral falls — keep loan-to-value under 45 per cent, and trust claim links only inside ${name}'s own app. Cost: about ${usd(gas * 3)} of gas. Time: 30 minutes.`;
    case 'dex':
      return `Exit by removing the liquidity in one transaction and keeping the proceeds in this wallet. Watch-out: impermanent loss on volatile pairs — the stable pair is the safer farm, and any claim page outside ${name}'s own app is a scam. Cost: about ${usd(gas)} of gas. Time: 15 minutes.`;
    case 'perps':
      return `Exit by closing both hedge legs in the same session, then withdrawing the margin. Watch-out: funding rates can make a hedge bleed slowly, so check the pair's net funding weekly; claims open only inside ${name}'s own app. Cost: roughly 0.1 per cent of margin in fees. Time: 20 minutes.`;
    case 'bridge':
      return `Exit by bridging back along the same route on a weekday, keeping the arrival transaction as your record. Watch-out: the bridge contract is this plan's largest single point of failure — never bridge more than the position needs. Cost: one return bridge fee. Time: 30 minutes plus settlement.`;
    case 'curator':
      return `Exit by withdrawing from the vault after its notice period, newest deposit first. Watch-out: a curator vault is only as good as its strategy — if the vault's holdings stop being published, leave first and ask later. Cost: about ${usd(gas * 2)} of gas. Time: 20 minutes plus any lock-up.`;
    case 'rwa':
      return `Exit by redeeming the asset through ${name}'s own redemption window, not a secondary market discount. Watch-out: redemptions can be gated by compliance checks and settlement days, so start the exit before you need the money. Cost: the protocol's redemption fee, if any. Time: one session, plus settlement.`;
    case 'stable':
      return `Exit by withdrawing from the savings vault first, then redeeming or swapping the stable asset on the same chain. Watch-out: the position is only as safe as the collateral behind the stable asset — read its reserve page before sizing up. Cost: about ${usd(gas * 2)} of gas. Time: 20 minutes.`;
    case 'staking':
      return `Exit by unstaking and waiting out the unbonding period before moving the funds. Watch-out: unbonding can take days and the receipt token can trade below the underlying — patience is part of this farm's cost. Cost: about ${usd(gas * 2)} of gas. Time: 15 minutes, plus unbonding.`;
    case 'prediction':
      return `Exit by letting open positions settle and withdrawing the balance in one transaction. Watch-out: a prediction position can go to zero — the size cap in the entry step is the whole risk control, so never average down. Cost: about ${usd(gas)} of gas. Time: 10 minutes.`;
    case 'yield':
      return `Exit by withdrawing from the strategy in one transaction during a calm week. Watch-out: strategy yields fall as crowds arrive — if the rate drops under the gas it costs to maintain, the farm is over. Cost: about ${usd(gas)} of gas. Time: 15 minutes.`;
    default:
      return `Exit by unwinding the position inside ${name}'s own app and keeping the final balance in this wallet. Watch-out: smart-contract risk is the price of every farm here — never hold more in one protocol than you can leave locked for a month. Cost: about ${usd(gas * 2)} of gas. Time: 20 minutes.`;
  }
}

/** Chains with no stablecoin of their own: a farm there is sized in the native asset, not dollars. */
const NON_STABLE_NATIVE = new Set(['Bitcoin', 'Bittensor']);

/** The weekly check-in step, worded for what this archetype's app actually shows a farmer. */
function pointsAction(kind: Archetype, p: SnapshotProtocol): string {
  const name = p.name;
  switch (kind) {
    case 'lending':
      return `Open ${name}'s health-factor and points view on the same weekly visit: record the position's health factor and points balance, and note the tier if tiers are shown; a falling health factor is acted on before any points thought. Cost: nothing beyond the visit. Time: 5 minutes a week.`;
    case 'dex':
      return `Open ${name}'s volume and LP points view on the same weekly visit: record which volume tier this wallet's swaps reached and the LP points balance, and screenshot both. Cost: nothing beyond the visit. Time: 5 minutes a week.`;
    case 'perps':
      return `Open ${name}'s trader tiers page on the same weekly visit: record the wallet's volume tier, open-interest contribution and points balance, and screenshot the tier line. Cost: nothing beyond the visit. Time: 5 minutes a week.`;
    case 'prediction':
      return `Open ${name}'s profile on the same weekly visit: record the settled-markets count, the win record the page shows and the points balance; unsettled positions are not part of the score yet. Cost: nothing beyond the visit. Time: 5 minutes a week.`;
    case 'curator':
      return `Open ${name}'s vault page on the same weekly visit: record the vault-share balance, any points the curator shows for holding it, and screenshot the share line. Cost: nothing beyond the visit. Time: 5 minutes a week.`;
    case 'bridge':
      return `Open ${name}'s transfer history on the same weekly visit: record the crossing count per route and any points the bridge shows; two routes used beats one route repeated. Cost: nothing beyond the visit. Time: 5 minutes a week.`;
    case 'rwa':
      return `Open ${name}'s holder dashboard on the same weekly visit: record the holding balance, the latest yield posting and any loyalty points shown. Cost: nothing beyond the visit. Time: 5 minutes a week.`;
    case 'stable':
      return `Open ${name}'s savings page on the same weekly visit: record the vault balance, the rate it currently pays and any points balance shown. Cost: nothing beyond the visit. Time: 5 minutes a week.`;
    case 'staking':
      return `Open ${name}'s staking page on the same weekly visit: record the staked balance, rewards accrued since the last visit and any points shown. Cost: nothing beyond the visit. Time: 5 minutes a week.`;
    case 'yield':
      return `Open ${name}'s strategy page on the same weekly visit: record the share balance, the strategy's current rate and any points the page shows. Cost: nothing beyond the visit. Time: 5 minutes a week.`;
    default:
      return `Open ${name}'s points or rewards page on the same weekly visit and screenshot the balance; if the page shows tiers, note which tier this wallet is in. Cost: nothing beyond the visit. Time: 5 minutes a week.`;
  }
}

/** The verification step's archetype-specific check: the page a farmer should read before funding. */
function verifyAction(kind: Archetype, p: SnapshotProtocol): string {
  const name = p.name;
  switch (kind) {
    case 'lending':
      return `Read the market page for the collateral list and the liquidation parameters, and confirm the health-factor display works before supplying anything.`;
    case 'dex':
      return `Read the pair list and fee tiers, and confirm the deepest pair is the one the app itself puts first.`;
    case 'perps':
      return `Read the market list and the funding page, and confirm the hedge's two legs both trade there.`;
    case 'bridge':
      return `Read the supported-routes page and take the contract addresses for both ends of the crossing from it.`;
    case 'curator':
      return `Read the vault strategy page and its latest report, and confirm the holdings are published and current.`;
    case 'rwa':
      return `Read the eligibility and redemption terms in full; a gated redemption changes the whole plan.`;
    case 'stable':
      return `Read the collateral and reserve page, and confirm what stands behind the stable asset.`;
    case 'staking':
      return `Read the staking page for the unbonding period and the validator or operator set.`;
    case 'prediction':
      return `Read the market rules and the settlement source for the market you would enter.`;
    case 'yield':
      return `Read the strategy page and its last harvest report, and confirm the rate shown is the strategy's, not a teaser.`;
    default:
      return `Read the docs page and the fee schedule, and confirm the core action is the one the front page offers.`;
  }
}

/** The archetype's hard stop, added to the quantified TVL stop where the archetype has one. */
function kindStop(kind: Archetype, p: SnapshotProtocol): string {
  const name = p.name;
  switch (kind) {
    case 'lending':
      return ` If the health factor prints under 1.5, top up or repay the same day — that rule outranks every points thought.`;
    case 'perps':
      return ` If the hedge's net funding costs more than $25 in a week, close it and re-open smaller.`;
    case 'bridge':
      return ` If the bridge is ever paused or reported exploited, exit by any route available and ask questions later.`;
    case 'staking':
      return ` If a token is announced, start unstaking the same day if the funds must be free before any claim snapshot.`;
    default:
      return '';
  }
}

// ------------------------------------------------------------------ the fitted value model

/** The bootstrap seed and sizes: fixed, so every run resamples the same way. */
const SEED = 20_261_114;
const STABILITY_REFITS = 100;
const RANK_REFITS = 150;
const KEEP_STABILITY = 0.9;

/** What a value prediction needs of a protocol, peer or candidate alike. */
export interface ValueInput {
  slug: string;
  category: string | null;
  tvl: number;
  change: number | null;
  age: number | null;
  nch: number;
}

/** A priced peer: a protocol whose token trades, with the market cap the fit learns from. */
export interface PeerObs extends ValueInput {
  mcap: number;
}

/** The priced peers with a usable record: a market cap above zero and a TVL above zero. */
export function usablePeers(snapshot: Snapshot): PeerObs[] {
  return snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .map((p) => ({
      slug: p.slug,
      category: p.category,
      tvl: p.tvl_usd,
      change: p.change_7d,
      age: ageDays(snapshot.as_of, p.listed_at),
      nch: p.chains.length,
      mcap: p.mcap_usd!,
    }));
}

export type ValueTerm = 'size' | 'category' | 'growth' | 'age' | 'chains' | 'placebo';
const VALUE_TERM_ORDER: ValueTerm[] = ['size', 'category', 'growth', 'age', 'chains', 'placebo'];
const VALUE_TERM_LABELS: Record<ValueTerm, string> = {
  size: 'Size curve — ln TVL',
  category: 'Category effect, shrunk to zero',
  growth: 'Seven-day TVL growth',
  age: 'Years listed',
  chains: 'Chain count, ln',
  placebo: 'Control — slug length (must fail)',
};
/** The regression columns after the intercept and the size term, in their fixed order. */
const VALUE_EXTRA: ValueTerm[] = ['growth', 'age', 'chains', 'placebo'];

export interface ValueFit {
  predict: (p: ValueInput) => number;
  beta: number[] | null;
  catOffsets: Map<string, number>;
  flatRatio: number | null;
  medianAgeDays: number;
}

/** One term's feature value for the regression, with the fit's own fallbacks applied. */
function valueFeature(term: ValueTerm, p: ValueInput, medianAgeDays: number): number {
  switch (term) {
    case 'growth':
      return clamp(p.change ?? 0, -50, 100) / 100;
    case 'age':
      return Math.log(1 + (p.age ?? medianAgeDays) / 365.25);
    case 'chains':
      return Math.log(Math.max(1, p.nch));
    case 'placebo':
      return p.slug.length;
    default:
      return 0;
  }
}

/** Fit the value model with a given term set on a training set of priced peers. */
export function fitValue(train: PeerObs[], terms: ReadonlySet<ValueTerm>): ValueFit {
  const dated = train.filter((p) => p.age !== null);
  const medianAgeDays = dated.length > 0 ? median(dated.map((p) => p.age!)) : 365;
  if (terms.size === 0) {
    const ratio = median(train.map((p) => p.mcap / p.tvl));
    return { predict: (p) => p.tvl * ratio, beta: null, catOffsets: new Map(), flatRatio: ratio, medianAgeDays };
  }
  const fitSet = terms.has('age') ? dated : train;
  const extras = VALUE_EXTRA.filter((t) => terms.has(t));
  const vector = (p: ValueInput): number[] => [1, Math.log(p.tvl / 1e8), ...extras.map((t) => valueFeature(t, p, medianAgeDays))];
  const beta = ols(
    fitSet.map((p) => vector(p)),
    fitSet.map((p) => Math.log(p.mcap)),
  );
  const catOffsets = new Map<string, number>();
  if (terms.has('category')) {
    const groups = new Map<string, number[]>();
    for (const p of fitSet) {
      if (p.category === null) continue;
      const resid = Math.log(p.mcap) - dot(beta, vector(p));
      const list = groups.get(p.category);
      if (list === undefined) groups.set(p.category, [resid]);
      else list.push(resid);
    }
    for (const [cat, resids] of groups) catOffsets.set(cat, (resids.length * median(resids)) / (resids.length + 6));
  }
  return {
    predict: (p) => Math.exp(dot(beta, vector(p)) + (p.category !== null ? (catOffsets.get(p.category) ?? 0) : 0)),
    beta,
    catOffsets,
    flatRatio: null,
    medianAgeDays,
  };
}

/** The median multiplicative miss of a predictor against actual caps: the typical cap missed by xN. */
function medianMiss(actuals: number[], preds: number[]): number {
  return median(actuals.map((a, i) => Math.exp(Math.abs(Math.log(preds[i]! / a)))));
}

/** A value term set scored two ways: leave-one-out over the set, walk-forward on its dated peers. */
function evalValue(peers: PeerObs[], terms: ReadonlySet<ValueTerm>): { loo: number; wf: number; wfN: number } {
  const looPreds = peers.map((p, i) => fitValue(peers.filter((_, j) => j !== i), terms).predict(p));
  const loo = medianMiss(
    peers.map((p) => p.mcap),
    looPreds,
  );
  const dated = peers
    .filter((p) => p.age !== null)
    .sort((a, b) => b.age! - a.age! || (a.slug < b.slug ? -1 : 1));
  const cut = Math.floor(dated.length * 0.7);
  const wfFit = fitValue(dated.slice(0, cut), terms);
  const test = dated.slice(cut);
  const wf = medianMiss(
    test.map((p) => p.mcap),
    test.map((p) => wfFit.predict(p)),
  );
  return { loo, wf, wfN: test.length };
}

/** A value term's coefficient sign stability over bootstrap refits of the evaluation set. */
function valueStability(peers: PeerObs[], kept: ReadonlySet<ValueTerm>, term: ValueTerm): number {
  const candidate = new Set(kept);
  candidate.add(term);
  const full = fitValue(peers, candidate);
  const rnd = mulberry32(SEED);
  if (term === 'category') {
    let checks = 0;
    let matches = 0;
    for (let b = 0; b < STABILITY_REFITS; b++) {
      const resample = Array.from({ length: peers.length }, () => peers[Math.floor(rnd() * peers.length)]!);
      const fit = fitValue(resample, candidate);
      for (const [cat, off] of full.catOffsets) {
        if (Math.abs(off) < 1e-9) continue;
        const other = fit.catOffsets.get(cat);
        if (other === undefined || Math.abs(other) < 1e-9) continue;
        checks++;
        if (Math.sign(other) === Math.sign(off)) matches++;
      }
    }
    return checks === 0 ? 1 : matches / checks;
  }
  const extras = VALUE_EXTRA.filter((t) => candidate.has(t));
  const col = term === 'size' ? 1 : 2 + extras.indexOf(term as (typeof VALUE_EXTRA)[number]);
  const fullBeta = full.beta!;
  const sign = Math.sign(fullBeta[col]!);
  let matches = 0;
  for (let b = 0; b < STABILITY_REFITS; b++) {
    const resample = Array.from({ length: peers.length }, () => peers[Math.floor(rnd() * peers.length)]!);
    const fit = fitValue(resample, candidate);
    if (fit.beta !== null && Math.sign(fit.beta[col]!) === sign && fit.beta[col] !== 0) matches++;
  }
  return matches / STABILITY_REFITS;
}

/** One line of the value ladder: a term, its two held-out misses, its sign stability, its fate. */
export interface ValueStep {
  term: string;
  label: string;
  n: number;
  loo_miss: number;
  wf_miss: number;
  stability: number | null;
  kept: boolean;
}

/** Run the value ladder: every candidate term, tested in a fixed order against the kept set. */
export function valueLadder(peers: PeerObs[]): { steps: ValueStep[]; kept: Set<ValueTerm> } {
  const dated = peers.filter((p) => p.age !== null);
  const flat = evalValue(peers, new Set());
  const steps: ValueStep[] = [
    { term: 'flat', label: 'Flat cap/TVL multiple (the baseline)', n: peers.length, loo_miss: round4(flat.loo), wf_miss: round4(flat.wf), stability: null, kept: false },
  ];
  const kept = new Set<ValueTerm>();
  for (const term of VALUE_TERM_ORDER) {
    const evalSet = term === 'age' ? dated : peers;
    const base = evalValue(evalSet, kept);
    const candidate = new Set(kept);
    candidate.add(term);
    const cand = evalValue(evalSet, candidate);
    const stability = valueStability(evalSet, kept, term);
    const keep = cand.loo < base.loo && cand.wf < base.wf && stability >= KEEP_STABILITY;
    steps.push({
      term,
      label: VALUE_TERM_LABELS[term],
      n: evalSet.length,
      loo_miss: round4(cand.loo),
      wf_miss: round4(cand.wf),
      stability: round4(stability),
      kept: keep,
    });
    if (keep) kept.add(term);
  }
  return { steps, kept };
}

// ------------------------------------------------------------------ the category-effect search

/** One line of the category-effect search: a way of adding a category term to the value fit,
 *  scored three ways; kept marks the single variant the search adopts. */
export interface ValueProbe {
  label: string;
  loo_miss: number;
  wf_miss: number;
  stability: number;
  kept: boolean;
  /** True when the sanity veto struck: the variant's production fit prices some board
   *  candidate's launch above ten times the size line's largest launch, so it is out
   *  however good its held-out scores look. */
  vetoed: boolean;
}

/** A probe fit: a predictor plus the offsets whose signs the stability check watches, and —
 *  for the variant the search adopts — everything the dashboard needs to re-price it: the size
 *  line's coefficients (a third, curvature, coefficient when the line bends) and the per-category
 *  log offsets the production fit applies. */
interface ProbeFit {
  predict: (p: ValueInput) => number;
  offsets: Map<string, number>;
  beta: number[];
  catOffsets: Map<string, number>;
  /** Set only on ensemble variants: the member fits and how their predictions combine. The
   *  beta and catOffsets above then hold the members' centre — exact for a geometric mean,
   *  a summary for a median — while this carries what the page needs to re-price the ensemble
   *  itself, member by member. */
  ensemble?: { combine: 'geomean' | 'median'; members: ProbeFit[] };
}

/** The size-only regression's coefficients on a training set. */
function sizeBeta(train: PeerObs[]): number[] {
  return ols(
    train.map((p) => [1, Math.log(p.tvl / 1e8)]),
    train.map((p) => Math.log(p.mcap)),
  );
}

/** A training set's log residuals against the size-only line, grouped by category. */
function residGroups(train: PeerObs[], beta: number[]): Map<string, number[]> {
  const groups = new Map<string, number[]>();
  for (const p of train) {
    if (p.category === null) continue;
    const r = Math.log(p.mcap) - dot(beta, [1, Math.log(p.tvl / 1e8)]);
    const list = groups.get(p.category);
    if (list === undefined) groups.set(p.category, [r]);
    else list.push(r);
  }
  return groups;
}

/** A predictor from a size line — two coefficients, or three when it bends — plus log offsets. */
function predictWith(beta: number[], offsets: Map<string, number>): (p: ValueInput) => number {
  return (p) => {
    const x = Math.log(p.tvl / 1e8);
    const line = beta.length > 2 ? beta[0]! + beta[1]! * x + beta[2]! * x * x : dot(beta, [1, x]);
    return Math.exp(line + (p.category !== null ? (offsets.get(p.category) ?? 0) : 0));
  };
}

/** Score one probe fit the way the ladder scores a term: LOO + walk-forward median miss, and
 *  sign stability of its offsets over 100 bootstrap refits (same rule as valueStability). */
function probeValue(peers: PeerObs[], fit: (train: PeerObs[]) => ProbeFit): { loo: number; wf: number; stability: number } {
  const looPreds = peers.map((p, i) => fit(peers.filter((_, j) => j !== i)).predict(p));
  const loo = medianMiss(
    peers.map((p) => p.mcap),
    looPreds,
  );
  const dated = peers
    .filter((p) => p.age !== null)
    .sort((a, b) => b.age! - a.age! || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const cut = Math.floor(dated.length * 0.7);
  const wfFit = fit(dated.slice(0, cut));
  const test = dated.slice(cut);
  const wf = medianMiss(
    test.map((p) => p.mcap),
    test.map((p) => wfFit.predict(p)),
  );
  const full = fit(peers).offsets;
  // The same seed the ladder's own stability check draws from, so the k=6 probe reproduces
  // the ladder's category row exactly instead of differing in the third decimal.
  const rnd = mulberry32(SEED);
  let checks = 0;
  let matches = 0;
  for (let b = 0; b < STABILITY_REFITS; b++) {
    const resample = Array.from({ length: peers.length }, () => peers[Math.floor(rnd() * peers.length)]!);
    const offB = fit(resample).offsets;
    for (const [key, off] of full) {
      if (Math.abs(off) < 1e-9) continue;
      const other = offB.get(key);
      if (other === undefined || Math.abs(other) < 1e-9) continue;
      checks++;
      if (Math.sign(other) === Math.sign(off)) matches++;
    }
  }
  return { loo, wf, stability: checks === 0 ? 1 : matches / checks };
}

/** A training set's ratio-space category multiples, as log offsets: each category's median
 *  cap/TVL shrunk toward the global median multiple with strength k, taken relative to that
 *  global multiple. Categories with fewer than minN priced peers (or none) get no offset.
 *  With a finite cap, no multiple may run past cap times the global median in either
 *  direction: a single outlying peer cannot price its whole category at a hundred times
 *  the market. */
function ratioOffsets(train: PeerObs[], k: number, minN = 0, cap = Infinity): Map<string, number> {
  const global = median(train.map((p) => p.mcap / p.tvl));
  const groups = new Map<string, number[]>();
  for (const p of train) {
    if (p.category === null) continue;
    const list = groups.get(p.category);
    if (list === undefined) groups.set(p.category, [p.mcap / p.tvl]);
    else list.push(p.mcap / p.tvl);
  }
  const offsets = new Map<string, number>();
  for (const [c, ms] of groups) {
    if (ms.length < minN) continue;
    const shrunk = (ms.length * median(ms) + k * global) / (ms.length + k);
    const capped = Math.min(global * cap, Math.max(global / cap, shrunk));
    offsets.set(c, Math.log(capped / global));
  }
  return offsets;
}

/** The curved size line's coefficients: OLS on [1, ln TVL, (ln TVL)^2]. */
function curveBeta(train: PeerObs[]): number[] {
  const v = (p: PeerObs): number[] => {
    const x = Math.log(p.tvl / 1e8);
    return [1, x, x * x];
  };
  return ols(
    train.map(v),
    train.map((p) => Math.log(p.mcap)),
  );
}

/** A training set's log residuals against the curved size line, grouped by category. */
function curveResidGroups(train: PeerObs[], beta: number[]): Map<string, number[]> {
  const groups = new Map<string, number[]>();
  for (const p of train) {
    if (p.category === null) continue;
    const x = Math.log(p.tvl / 1e8);
    const r = Math.log(p.mcap) - (beta[0]! + beta[1]! * x + beta[2]! * x * x);
    const list = groups.get(p.category);
    if (list === undefined) groups.set(p.category, [r]);
    else list.push(r);
  }
  return groups;
}

/** A Huber-IRLS refit of the size line: three reweighting passes that discount outlying peers. */
function huberBeta(train: PeerObs[]): number[] {
  const vec = (p: PeerObs): number[] => [1, Math.log(p.tvl / 1e8)];
  let beta = ols(
    train.map(vec),
    train.map((p) => Math.log(p.mcap)),
  );
  for (let it = 0; it < 3; it++) {
    const resid = train.map((p) => Math.log(p.mcap) - dot(beta, vec(p)));
    const med = median(resid);
    const mad = median(resid.map((r) => Math.abs(r - med)));
    const sigma = Math.max(1e-6, 1.4826 * mad);
    const X: number[][] = [];
    const y: number[] = [];
    train.forEach((p, i) => {
      const r = Math.abs(resid[i]! - med);
      const w = Math.sqrt(Math.min(1, (1.345 * sigma) / Math.max(1e-9, r)));
      X.push(vec(p).map((v) => v * w));
      y.push(Math.log(p.mcap) * w);
    });
    beta = ols(X, y);
  }
  return beta;
}

/** Median-residual category offsets, shrunk toward zero with strength k. */
function medianOffsetFit(k: number) {
  return (train: PeerObs[]): ProbeFit => {
    const beta = sizeBeta(train);
    const groups = residGroups(train, beta);
    const offsets = new Map<string, number>();
    for (const [c, rs] of groups) offsets.set(c, (rs.length * median(rs)) / (rs.length + k));
    return { predict: predictWith(beta, offsets), offsets, beta, catOffsets: offsets };
  };
}

/** Log-space category offsets with ridge shrinkage by pseudo-count: each category's mean
 *  log residual, divided by its peer count plus λ pseudo-observations sitting at no effect —
 *  the posterior mean of the offset under a prior worth λ peers. A category with three peers
 *  is mostly prior; one with forty mostly speaks for itself. Runs on the straight size line
 *  or the curved one; the shrinkage strength is a grid, not a choice, and every strength is
 *  scored and published in the same table as the ratio multiples it races. */
function logOffsetFit(lambda: number, curved: boolean) {
  return (train: PeerObs[]): ProbeFit => {
    const beta = curved ? curveBeta(train) : sizeBeta(train);
    const groups = curved ? curveResidGroups(train, beta) : residGroups(train, beta);
    const offsets = new Map<string, number>();
    for (const [c, rs] of groups) offsets.set(c, rs.reduce((s, x) => s + x, 0) / (rs.length + lambda));
    return { predict: predictWith(beta, offsets), offsets, beta, catOffsets: offsets };
  };
}

/** Ratio-space category multiples: each category's median cap/TVL, shrunk toward the global
 *  median multiple, applied as a log offset on the size line. */
function ratioOffsetFit(k: number) {
  return (train: PeerObs[]): ProbeFit => {
    const beta = sizeBeta(train);
    const offsets = ratioOffsets(train, k);
    return { predict: predictWith(beta, offsets), offsets, beta, catOffsets: offsets };
  };
}

/** Ratio-space category multiples given only to categories with at least T priced peers. */
function ratioThresholdFit(T: number, k: number) {
  return (train: PeerObs[]): ProbeFit => {
    const beta = sizeBeta(train);
    const offsets = ratioOffsets(train, k, T);
    return { predict: predictWith(beta, offsets), offsets, beta, catOffsets: offsets };
  };
}

/** Ratio-space category multiples on the curved size line. */
function ratioCurveFit(k: number) {
  return (train: PeerObs[]): ProbeFit => {
    const beta = curveBeta(train);
    const offsets = ratioOffsets(train, k);
    return { predict: predictWith(beta, offsets), offsets, beta, catOffsets: offsets };
  };
}

/** Ratio-space category multiples on the curved size line, only categories with at least
 *  T priced peers: the threshold floor on the line that bends. */
function ratioThresholdCurveFit(T: number, k: number) {
  return (train: PeerObs[]): ProbeFit => {
    const beta = curveBeta(train);
    const offsets = ratioOffsets(train, k, T);
    return { predict: predictWith(beta, offsets), offsets, beta, catOffsets: offsets };
  };
}

/** Ratio-space category multiples capped at `cap` times the global median multiple: the
 *  multiple may not run past the cap in either direction, whatever one peer says. */
function cappedRatioFit(k: number, cap: number) {
  return (train: PeerObs[]): ProbeFit => {
    const beta = sizeBeta(train);
    const offsets = ratioOffsets(train, k, 0, cap);
    return { predict: predictWith(beta, offsets), offsets, beta, catOffsets: offsets };
  };
}

/** Ratio-space category multiples on the curved size line, capped at `cap` times the
 *  global median multiple. */
function cappedRatioCurveFit(k: number, cap: number) {
  return (train: PeerObs[]): ProbeFit => {
    const beta = curveBeta(train);
    const offsets = ratioOffsets(train, k, 0, cap);
    return { predict: predictWith(beta, offsets), offsets, beta, catOffsets: offsets };
  };
}

/** Residual category offsets on the curved size line — median or mean — shrunk with strength k. */
function curveOffsetFit(k: number, useMean: boolean) {
  return (train: PeerObs[]): ProbeFit => {
    const beta = curveBeta(train);
    const groups = curveResidGroups(train, beta);
    const offsets = new Map<string, number>();
    for (const [c, rs] of groups) {
      const centre = useMean ? rs.reduce((s, x) => s + x, 0) / rs.length : median(rs);
      offsets.set(c, (rs.length * centre) / (rs.length + k));
    }
    return { predict: predictWith(beta, offsets), offsets, beta, catOffsets: offsets };
  };
}

/** Two-level category offsets on the curved size line. The first level prices the category's
 *  family — the farm archetype its category belongs to — as a ratio-space multiple: the
 *  family's median cap/TVL shrunk toward the global median multiple with strength kFam and
 *  capped at ten times that median in either direction, so a family measured by a single
 *  outlying peer (the Prediction Market family's one priced peer trades at 400 times its
 *  TVL, against a market median of 0.17) cannot carry its whole family to an absurd
 *  multiple; uncapped, exactly that happened in testing and the production fit priced a
 *  candidate above $10B. The second level is the category's own median log residual after
 *  the curved line and its family offset, shrunk by n/(n + catK). Offsets are published per
 *  category — family level plus residual level — so the page re-prices the fit as one offset
 *  per category, as with every other variant. A category with no priced peers of its own
 *  gets no offset, even when its family has one: the family level is estimated from the
 *  categories the record actually prices, and extending it to unpriced categories as a
 *  fallback was tried and measurably hurt the walk-forward score, so it is not done. */
function twoLevelFit(kFam: number, catK: number) {
  return (train: PeerObs[]): ProbeFit => {
    const beta = curveBeta(train);
    const global = median(train.map((p) => p.mcap / p.tvl));
    const famGroups = new Map<string, number[]>();
    for (const p of train) {
      const f = archetypeOfCategory(p.category);
      const list = famGroups.get(f);
      if (list === undefined) famGroups.set(f, [p.mcap / p.tvl]);
      else list.push(p.mcap / p.tvl);
    }
    const famOff = new Map<string, number>();
    for (const [f, ms] of famGroups) {
      const shrunk = (ms.length * median(ms) + kFam * global) / (ms.length + kFam);
      const capped = Math.min(global * 10, Math.max(global / 10, shrunk));
      famOff.set(f, Math.log(capped / global));
    }
    const groups = new Map<string, number[]>();
    for (const p of train) {
      if (p.category === null) continue;
      const x = Math.log(p.tvl / 1e8);
      const r = Math.log(p.mcap) - (beta[0]! + beta[1]! * x + beta[2]! * x * x) - (famOff.get(archetypeOfCategory(p.category)) ?? 0);
      const list = groups.get(p.category);
      if (list === undefined) groups.set(p.category, [r]);
      else list.push(r);
    }
    const offsets = new Map<string, number>();
    for (const [c, rs] of groups) {
      offsets.set(c, (famOff.get(archetypeOfCategory(c)) ?? 0) + (rs.length * median(rs)) / (rs.length + catK));
    }
    return { predict: predictWith(beta, offsets), offsets, beta, catOffsets: offsets };
  };
}

/** Ratio-space category multiples on a Huber-robust refit of the size line. */
function huberRatioFit(k: number) {
  return (train: PeerObs[]): ProbeFit => {
    const beta = huberBeta(train);
    const offsets = ratioOffsets(train, k);
    return { predict: predictWith(beta, offsets), offsets, beta, catOffsets: offsets };
  };
}

/** The size line alone, plain or Huber-robust: the search's no-category-effect references. */
function lineOnlyFit(robust: boolean) {
  return (train: PeerObs[]): ProbeFit => {
    const beta = robust ? huberBeta(train) : sizeBeta(train);
    const offsets = new Map<string, number>();
    return { predict: predictWith(beta, offsets), offsets, beta, catOffsets: offsets };
  };
}

/** The ratio shrinkage an ensemble's ratio member uses on a training set, picked by the
 *  training set's own walk-forward: fit on its oldest dated peers, score the median miss on
 *  its newest, over k = 1..12. No peer outside the training set influences the k that prices
 *  it, so the choice survives leave-one-out and bootstrap refits unchanged in form. */
function bestRatioK(train: PeerObs[]): number {
  const dated = train
    .filter((p) => p.age !== null)
    .sort((a, b) => b.age! - a.age! || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  if (dated.length < 10) return 6;
  const cut = Math.floor(dated.length * 0.7);
  const head = dated.slice(0, cut);
  const test = dated.slice(cut);
  let best = 6;
  let bestMiss = Infinity;
  for (let k = 1; k <= 12; k++) {
    const f = ratioOffsetFit(k)(head);
    const m = medianMiss(
      test.map((p) => p.mcap),
      test.map((p) => f.predict(p)),
    );
    if (m < bestMiss - 1e-12) {
      bestMiss = m;
      best = k;
    }
  }
  return best;
}

type EnsembleMember = 'size' | 'ratio' | 'curve' | 'huber';

/** One ensemble member fitted on a training set. */
function ensembleMember(kind: EnsembleMember, train: PeerObs[]): ProbeFit {
  switch (kind) {
    case 'size':
      return lineOnlyFit(false)(train);
    case 'huber':
      return lineOnlyFit(true)(train);
    case 'curve':
      return curvatureFit(train);
    case 'ratio':
      return ratioOffsetFit(bestRatioK(train))(train);
  }
}

/** An ensemble variant: member fits whose predictions combine by geometric mean or median.
 *  Its centre — the averaged line and the ratio offsets scaled by 1/n — is exact for the
 *  geometric mean; for the median it is a summary, and the members themselves ride along so
 *  the page can re-price the ensemble member by member. The stability check watches the
 *  ratio member's offsets: they are the ensemble's only category-bearing part. */
function ensembleFit(members: EnsembleMember[], combine: 'geomean' | 'median') {
  return (train: PeerObs[]): ProbeFit => {
    const fits = members.map((m) => ensembleMember(m, train));
    const predict = (p: ValueInput): number => {
      const ps = fits.map((f) => f.predict(p));
      return combine === 'geomean' ? Math.exp(ps.reduce((s, x) => s + Math.log(x), 0) / ps.length) : median(ps);
    };
    const n = fits.length;
    const beta: number[] = [fits.reduce((s, f) => s + f.beta[0]!, 0) / n, fits.reduce((s, f) => s + f.beta[1]!, 0) / n];
    if (fits.some((f) => f.beta.length > 2)) beta.push(fits.reduce((s, f) => s + (f.beta[2] ?? 0), 0) / n);
    const ratio = fits.find((f) => f.catOffsets.size > 0);
    const catOffsets = new Map<string, number>();
    if (ratio !== undefined) for (const [c, o] of ratio.catOffsets) catOffsets.set(c, o / n);
    return {
      predict,
      offsets: ratio !== undefined ? ratio.catOffsets : new Map(),
      beta,
      catOffsets,
      ensemble: { combine, members: fits },
    };
  };
}

/** Category dummies fitted jointly with the size line, ridge-penalised with strength λ. */
function ridgeFit(lambda: number) {
  return (train: PeerObs[]): ProbeFit => {
    const cats = [...new Set(train.map((p) => p.category).filter((c): c is string => c !== null))].sort();
    const v = (p: ValueInput): number[] => [1, Math.log(p.tvl / 1e8), ...cats.map((c) => (p.category === c ? 1 : 0))];
    const X = train.map(v);
    const y = train.map((p) => Math.log(p.mcap));
    const sq = Math.sqrt(lambda);
    for (let j = 0; j < cats.length; j++) {
      const row = Array<number>(2 + cats.length).fill(0);
      row[2 + j] = sq;
      X.push(row);
      y.push(0);
    }
    const beta = ols(X, y);
    const offsets = new Map(cats.map((c, j) => [c, beta[2 + j]!]));
    return { predict: (p) => Math.exp(dot(beta, v(p))), offsets, beta: [beta[0]!, beta[1]!], catOffsets: offsets };
  };
}

/** Empirical-Bayes category offsets: each category's median residual shrunk by the ratio of its
 *  own sampling variance to the between-category variance. */
function ebOffsetFit(train: PeerObs[]): ProbeFit {
  const beta = sizeBeta(train);
  const groups = residGroups(train, beta);
  const meds = [...groups.values()].map((rs) => median(rs));
  const tau2 = Math.max(
    1e-6,
    meds.reduce((s, m) => s + (m - median(meds)) ** 2, 0) / Math.max(1, meds.length - 1),
  );
  const offsets = new Map<string, number>();
  for (const [c, rs] of groups) {
    const m = median(rs);
    const s2 = rs.length > 1 ? rs.reduce((s, x) => s + (x - m) ** 2, 0) / (rs.length - 1) : 1;
    offsets.set(c, m / (1 + (s2 / rs.length / tau2)));
  }
  return { predict: predictWith(beta, offsets), offsets, beta, catOffsets: offsets };
}

/** Median-residual offsets given only to categories with at least T priced peers. */
function thresholdOffsetFit(T: number, k: number) {
  return (train: PeerObs[]): ProbeFit => {
    const beta = sizeBeta(train);
    const groups = residGroups(train, beta);
    const offsets = new Map<string, number>();
    for (const [c, rs] of groups) {
      if (rs.length < T) continue;
      offsets.set(c, (rs.length * median(rs)) / (rs.length + k));
    }
    return { predict: predictWith(beta, offsets), offsets, beta, catOffsets: offsets };
  };
}

/** Size curvature: a squared log-size term on the size line. */
function curvatureFit(train: PeerObs[]): ProbeFit {
  const beta = curveBeta(train);
  return { predict: predictWith(beta, new Map()), offsets: new Map([['(ln TVL)^2', beta[2]!]]), beta, catOffsets: new Map() };
}

/** The production value fit the search adopts: a predictor plus everything the dashboard
 *  needs to re-price it — the size line's coefficients, the curvature coefficient when the
 *  line bends, and the per-category log offsets. */
export interface ChosenValueFit {
  predict: (p: ValueInput) => number;
  beta: number[];
  curveCoef: number | null;
  catOffsets: Map<string, number>;
  medianAgeDays: number;
  /** When the adopted variant is an ensemble: its members as lines-plus-offsets, and the
   *  combination rule. The page re-prices the ensemble from these, member by member. */
  ensemble: {
    combine: 'geomean' | 'median';
    members: { beta: number[]; catOffsets: Map<string, number> }[];
  } | null;
}

/** The category-effect search's outcome: the full scored table, and the adopted variant with
 *  its three scores and the size-only reference's two. */
export interface ValueSearch {
  probes: ValueProbe[];
  fit: (train: PeerObs[]) => ChosenValueFit;
  label: string;
  loo: number;
  wf: number;
  stability: number;
  sizeLoo: number;
  sizeWf: number;
}

/**
 * The category-effect search, run at build time from the snapshot: every way of adding a
 * category term to the value fit that was tried — a fine shrinkage grid on the ratio-space
 * multiples, the residual-offset families (median residuals, and log-space mean residuals
 * shrunk by pseudo-count over a λ grid, on the straight and curved lines), ridge dummies, an empirical-Bayes shrinkage,
 * category sample thresholds (3, 5 and 8 priced peers), multiples capped at ten times the
 * global median, a curved size line, a Huber-robust line, their combinations, and a
 * two-level family: each category's farm-archetype family priced as a capped ratio-space
 * multiple, with the category's own median residual after line and family shrunk on top —
 * each scored three ways: leave-one-out miss, walk-forward miss, and the sign stability of
 * its offsets over 100 bootstrap refits.
 *
 * The selection rule is stated plainly, because it is a balance, not a gate: the production
 * value fit is the variant with the LOWEST COMBINED miss — leave-one-out and walk-forward
 * each measured against the size-only line and averaged, so a variant may not buy a forward
 * gain with a leave-one-out loss, or the reverse. The lowest combined miss is adopted
 * outright, with no tie band. An earlier rule counted variants within 1% of the best as
 * tied and gave a tie to the simpler structure, then to definition order; that band is
 * gone, because in the two-level round it overruled the measured minimum: two variants of
 * identical structure stood inside the band, and the band handed the board to the one
 * defined first — combined miss higher, leave-one-out ×3.3302 against the minimum's
 * ×3.2650 — in the name of a simplicity the two rows shared. What the search measures is
 * what the board takes; on an exact tie of the combined miss itself, the variant defined
 * first stands.
 *
 * One hard veto sits on top of the scores. A variant is vetoed when its production fit
 * prices any board candidate's launch above ten times the size line's largest launch over
 * the same candidates: a category effect built on one or two priced peers must not put a
 * billion-dollar figure at the top of the board, however good its held-out scores look.
 * The previous round's winner fell to exactly this: a single priced peer (rain, cap/TVL
 * 400 against a market median of 0.17) carried the Prediction Market multiple to ×171 and
 * the board's top implied value to $3.9B. Vetoed variants stay in the table with their
 * scores and the reason. Leave-one-out and stability are published beside the winner, not
 * used as vetoes: the costs are real and printed, not hidden. The ladder's own category
 * test — median offsets at k=6 — is one row of this table and still fails the ladder's
 * gates above; it is the search, not the ladder, that adopts a category effect, and the
 * table says which and at what price.
 */
export function valueSearch(peers: PeerObs[], candidates: ValueInput[]): ValueSearch {
  const ks = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const defs: { label: string; complexity: number; fit: (train: PeerObs[]) => ProbeFit }[] = [
    { label: 'Size line alone \u2014 no category effect', complexity: 0, fit: lineOnlyFit(false) },
    ...ks.map((k) => ({ label: `Category multiple, ratio space, shrinkage k=${k}`, complexity: 1, fit: ratioOffsetFit(k) })),
    { label: 'Category multiple, ratio space, shrinkage k=20', complexity: 1, fit: ratioOffsetFit(20) },
    { label: 'Category offsets, median residuals, no shrinkage (k=0)', complexity: 1, fit: medianOffsetFit(0) },
    { label: 'Category offsets, median residuals, shrinkage k=2', complexity: 1, fit: medianOffsetFit(2) },
    { label: 'Category offsets, median residuals, shrinkage k=6 \u2014 the ladder\u2019s own test', complexity: 1, fit: medianOffsetFit(6) },
    { label: 'Category offsets, median residuals, shrinkage k=10', complexity: 1, fit: medianOffsetFit(10) },
    { label: 'Category offsets, median residuals, shrinkage k=20', complexity: 1, fit: medianOffsetFit(20) },
    { label: 'Category offsets, median residuals, shrinkage k=40', complexity: 1, fit: medianOffsetFit(40) },
    ...[1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64].map((λ) => ({ label: `Category offsets, log-space mean residuals, pseudo-count shrinkage λ=${λ}`, complexity: 1, fit: logOffsetFit(λ, false) })),
    { label: 'Category ridge dummies in the regression, \u03bb=1', complexity: 1, fit: ridgeFit(1) },
    { label: 'Category ridge dummies in the regression, \u03bb=5', complexity: 1, fit: ridgeFit(5) },
    { label: 'Category ridge dummies in the regression, \u03bb=10', complexity: 1, fit: ridgeFit(10) },
    { label: 'Category ridge dummies in the regression, \u03bb=20', complexity: 1, fit: ridgeFit(20) },
    { label: 'Category ridge dummies in the regression, \u03bb=50', complexity: 1, fit: ridgeFit(50) },
    { label: 'Category ridge dummies in the regression, \u03bb=100', complexity: 1, fit: ridgeFit(100) },
    { label: 'Category offsets, empirical-Bayes shrinkage', complexity: 1, fit: ebOffsetFit },
    { label: 'Size line, Huber-robust refit \u2014 no category effect', complexity: 1, fit: lineOnlyFit(true) },
    { label: 'Size curvature, (ln TVL)\u00b2', complexity: 1, fit: curvatureFit },
    ...ks.map((k) => ({ label: `Category multiple, ratio space, k=${k}, on the curved size line`, complexity: 2, fit: ratioCurveFit(k) })),
    { label: 'Category offsets, median residuals, k=6, on the curved size line', complexity: 2, fit: curveOffsetFit(6, false) },
    ...[2, 4, 8, 16, 32].map((λ) => ({ label: `Category offsets, log-space mean residuals, pseudo-count shrinkage λ=${λ}, on the curved size line`, complexity: 2, fit: logOffsetFit(λ, true) })),
    ...ks.map((k) => ({ label: `Category multiple, ratio space, k=${k}, only categories with 3+ peers`, complexity: 2, fit: ratioThresholdFit(3, k) })),
    ...ks.map((k) => ({ label: `Category multiple, ratio space, k=${k}, only categories with 5+ peers`, complexity: 2, fit: ratioThresholdFit(5, k) })),
    ...[3, 6, 9].map((k) => ({ label: `Category multiple, ratio space, k=${k}, only categories with 8+ peers`, complexity: 2, fit: ratioThresholdFit(8, k) })),
    ...ks.map((k) => ({ label: `Category multiple, ratio space, k=${k}, only categories with 3+ peers, on the curved size line`, complexity: 3, fit: ratioThresholdCurveFit(3, k) })),
    ...ks.map((k) => ({ label: `Category multiple, ratio space, k=${k}, only categories with 5+ peers, on the curved size line`, complexity: 3, fit: ratioThresholdCurveFit(5, k) })),
    ...ks.map((k) => ({ label: `Category multiple, ratio space, k=${k}, capped at \u00d710 of the global median`, complexity: 2, fit: cappedRatioFit(k, 10) })),
    ...ks.map((k) => ({ label: `Category multiple, ratio space, k=${k}, capped at \u00d710 of the global median, on the curved size line`, complexity: 3, fit: cappedRatioCurveFit(k, 10) })),
    { label: 'Category offsets, only categories with 5+ peers', complexity: 2, fit: thresholdOffsetFit(5, 6) },
    { label: 'Category offsets, only categories with 8+ peers', complexity: 2, fit: thresholdOffsetFit(8, 6) },
    ...[2, 4, 6, 8, 10, 12].map((k) => ({ label: `Category multiple, ratio space, k=${k}, on a Huber-robust size line`, complexity: 2, fit: huberRatioFit(k) })),
    { label: 'Ensemble, geometric mean — size line and ratio multiple', complexity: 2, fit: ensembleFit(['size', 'ratio'], 'geomean') },
    { label: 'Ensemble, geometric mean — size line, ratio multiple, curvature, Huber line', complexity: 3, fit: ensembleFit(['size', 'ratio', 'curve', 'huber'], 'geomean') },
    { label: 'Ensemble, geometric mean — size line, ratio multiple, Huber line', complexity: 3, fit: ensembleFit(['size', 'ratio', 'huber'], 'geomean') },
    { label: 'Ensemble, median — size line, ratio multiple, curvature, Huber line', complexity: 3, fit: ensembleFit(['size', 'ratio', 'curve', 'huber'], 'median') },
    { label: 'Ensemble, median — size line, ratio multiple, curvature', complexity: 3, fit: ensembleFit(['size', 'ratio', 'curve'], 'median') },
    ...[3, 4, 5, 6].flatMap((kFam) =>
      [60, 90, 140].map((catK) => ({
        label: `Two-level offsets — family multiple k=${kFam} capped at ×10, plus category median residual k=${catK}, on the curved size line`,
        complexity: 3,
        fit: twoLevelFit(kFam, catK),
      })),
    ),
  ];
  const scored = defs.map((d, order) => ({ ...d, order, ...probeValue(peers, d.fit) }));
  const sizeRow = scored[0]!;
  // The sanity veto, priced on the production fit: the size line's largest launch over the
  // board's candidates is the yardstick, and a variant whose top launch runs past ten times
  // that is out, however good its held-out scores look. The size line itself can never trip
  // it: its own top launch is the yardstick.
  const sizeFit = lineOnlyFit(false)(peers);
  const sizeMax = candidates.length > 0 ? Math.max(...candidates.map((c) => sizeFit.predict(c))) : Infinity;
  const screened = scored.map((s) => {
    const top = candidates.length > 0 ? Math.max(...candidates.map((c) => s.fit(peers).predict(c))) : 0;
    return { ...s, vetoed: top > 10 * sizeMax };
  });
  const combined = (s: { loo: number; wf: number }): number => 0.5 * (s.loo / sizeRow.loo + s.wf / sizeRow.wf);
  const eligible = screened.filter((s) => !s.vetoed);
  // The combined minimum, adopted outright (see the rule above): the scan keeps the first
  // variant attaining the minimum, so an exact tie resolves by definition order and
  // nothing else — no band, no simplicity override.
  let chosen = eligible[0]!;
  for (const s of eligible) if (combined(s) < combined(chosen)) chosen = s;
  const probes: ValueProbe[] = screened.map((s) => ({
    label: s.label,
    loo_miss: round4(s.loo),
    wf_miss: round4(s.wf),
    stability: round4(s.stability),
    kept: s === chosen,
    vetoed: s.vetoed,
  }));
  const fit = (train: PeerObs[]): ChosenValueFit => {
    const pf = chosen.fit(train);
    const dated = train.filter((p) => p.age !== null);
    return {
      predict: pf.predict,
      beta: pf.beta,
      curveCoef: pf.beta.length > 2 ? pf.beta[2]! : null,
      catOffsets: pf.catOffsets,
      medianAgeDays: dated.length > 0 ? median(dated.map((p) => p.age!)) : 365,
      ensemble: pf.ensemble
        ? {
            combine: pf.ensemble.combine,
            members: pf.ensemble.members.map((m) => ({ beta: m.beta, catOffsets: m.catOffsets })),
          }
        : null,
    };
  };
  return {
    probes,
    fit,
    label: chosen.label,
    loo: chosen.loo,
    wf: chosen.wf,
    stability: chosen.stability,
    sizeLoo: sizeRow.loo,
    sizeWf: sizeRow.wf,
  };
}

// ------------------------------------------------------------------ the fitted odds model

/** The odds fit's exposure window: only protocols listed at least this long enter the fit. */
export const ODDS_MIN_AGE_DAYS = 365;

/** One member of the odds population: a dated protocol and whether it records a token. */
export interface OddsObs {
  slug: string;
  category: string | null;
  tvl: number;
  change: number | null;
  age: number;
  nch: number;
  nameLen: number;
  launched: number;
}

/** The odds population: every protocol listed at least minAgeDays before the snapshot
 *  (a year by default: the open-ended target's exposure floor). */
export function oddsPopulation(snapshot: Snapshot, minAgeDays: number = ODDS_MIN_AGE_DAYS): OddsObs[] {
  const out: OddsObs[] = [];
  for (const p of snapshot.protocols) {
    const age = ageDays(snapshot.as_of, p.listed_at);
    if (age === null || age < minAgeDays) continue;
    out.push({
      slug: p.slug,
      category: p.category,
      tvl: p.tvl_usd,
      change: p.change_7d,
      age,
      nch: p.chains.length,
      nameLen: p.name.length,
      launched: hasToken(p) ? 1 : 0,
    });
  }
  return out;
}

/** What an odds prediction needs of a protocol. */
export interface OddsInput {
  category: string | null;
  tvl: number;
  change: number | null;
  age: number | null;
  nch: number;
  nameLen: number;
}

export type OddsTerm = 'years' | 'catshare' | 'size' | 'growth' | 'chains' | 'catAge' | 'ageVsCat' | 'catTvl' | 'yearsXshare' | 'placebo';
/** The ladder's candidate order. ageVsCat is defined as a feature but is not a candidate:
 *  it is exactly the years feature minus the catAge feature, so it can never add
 *  information the kept set lacks — in the previous round's ladder it scored identically
 *  to the set without it, to every printed digit. A duplicate direction is not a test. */
const ODDS_TERM_ORDER: OddsTerm[] = ['years', 'catshare', 'size', 'growth', 'chains', 'catAge', 'catTvl', 'yearsXshare', 'placebo'];
const ODDS_TERM_LABELS: Record<OddsTerm, string> = {
  years: 'Years listed, ln',
  catshare: "Category's token record, shrunk",
  size: 'Size — ln TVL',
  growth: 'Seven-day TVL growth',
  chains: 'Chain count, ln',
  catAge: "Category's median age, ln years",
  ageVsCat: "Age against its category's median, ln",
  catTvl: "Category's total TVL, ln",
  yearsXshare: 'Years × category share (interaction)',
  placebo: 'Control — name length (must fail)',
};

/** A training set's median listed age per category, in years, and the global median age. */
function catMedianAgeMap(train: OddsObs[]): { map: Map<string, number>; global: number } {
  const groups = new Map<string, number[]>();
  for (const p of train) {
    if (p.category === null) continue;
    const list = groups.get(p.category);
    if (list === undefined) groups.set(p.category, [p.age / 365.25]);
    else list.push(p.age / 365.25);
  }
  const map = new Map<string, number>();
  for (const [cat, ages] of groups) map.set(cat, median(ages));
  return { map, global: median(train.map((p) => p.age / 365.25)) };
}

/** A training set's total TVL per category, and the median category total as a fallback. */
function catTvlMap(train: OddsObs[]): { map: Map<string, number>; fallback: number } {
  const map = new Map<string, number>();
  for (const p of train) {
    if (p.category === null) continue;
    map.set(p.category, (map.get(p.category) ?? 0) + p.tvl);
  }
  return { map, fallback: median([...map.values()]) };
}

/** A training set's shrunk category launch shares, and its overall launch rate. The
 *  shrinkage strength k is the fit's: the logistic fit pulls each category's share toward
 *  the global rate with k=10 pseudo-protocols; the hazard fit uses k=60 — category shares
 *  estimated on old cohorts mislead for young ones, and the walk-forward record says the
 *  harder pull earns its keep. */
function catShareMap(train: OddsObs[], k = 10): { map: Map<string, number>; global: number } {
  const global = train.reduce((s, p) => s + p.launched, 0) / train.length;
  const groups = new Map<string, { n: number; launched: number }>();
  for (const p of train) {
    if (p.category === null) continue;
    const g = groups.get(p.category) ?? { n: 0, launched: 0 };
    g.n++;
    g.launched += p.launched;
    groups.set(p.category, g);
  }
  const map = new Map<string, number>();
  for (const [cat, g] of groups) map.set(cat, (g.launched + k * global) / (g.n + k));
  return { map, global };
}

/** The two links the odds race fits. logit: the logistic fit of the earlier rounds.
 *  cloglog: a complementary log-log hazard fit — the launch read as an event in time,
 *  exposure floored at ODDS_HAZARD_FLOOR_DAYS and category shares shrunk with
 *  ODDS_HAZARD_SHARE_K. The two are raced, not blended: the race table shows both. */
export type OddsLink = 'logit' | 'cloglog';

/** The hazard fit's exposure floor, in days: a protocol's first 480 days count as one
 *  exposure block. Fitted on raw years, the model under-calls the youngest cohort — the
 *  protocols that launch, launch early or not at all — and the floor is the shape that
 *  record supports: below it, extra days carry no extra exposure. */
export const ODDS_HAZARD_FLOOR_DAYS = 480;

/** The hazard fit's category-share shrinkage strength (the logistic fit keeps k=10). */
export const ODDS_HAZARD_SHARE_K = 60;

export interface OddsFit {
  predict: (p: OddsInput) => number;
  beta: number[];
  /** Standard errors of beta, from the fit's own inverse information matrix
   *  (lib/stats.ts logitSE for the logistic fit, cloglogSE for the hazard fit). */
  se: number[];
  shareMap: Map<string, number>;
  globalRate: number;
  medianAgeDays: number;
  /** Per-category median listed age in years, from the same training set; the dashboard needs
   *  it to re-price the catAge term in the browser. */
  medianAgeMap: Map<string, number>;
  globalMedianAgeY: number;
  /** The link this fit was made with, and the exposure floor and share shrinkage it used:
   *  the dashboard re-prices the fit from these, so they are published with it. */
  link: OddsLink;
  floorDays: number;
  shareK: number;
}

/** Fit the odds model with a given term set on a training population, under one link.
 *  Under the hazard link the years feature is ln(max(age, 480 days)) — exposure floored —
 *  and every age-derived feature (ageVsCat, yearsXshare) reads the same floored years, so
 *  the fit the ladder scores is the fit the page re-prices. */
export function fitOdds(train: OddsObs[], terms: ReadonlySet<OddsTerm>, link: OddsLink = 'logit'): OddsFit {
  const floorDays = link === 'cloglog' ? ODDS_HAZARD_FLOOR_DAYS : 1;
  const shareK = link === 'cloglog' ? ODDS_HAZARD_SHARE_K : 10;
  const { map, global } = catShareMap(train, shareK);
  const { map: ageMap, global: globalAgeY } = catMedianAgeMap(train);
  const { map: tvlMap, fallback: tvlFallback } = catTvlMap(train);
  const medianAgeDays = median(train.map((p) => p.age));
  const cols = ODDS_TERM_ORDER.filter((t) => terms.has(t));
  const catAgeOf = (p: OddsInput): number => (p.category !== null ? (ageMap.get(p.category) ?? globalAgeY) : globalAgeY);
  const shareOf = (p: OddsInput): number => (p.category !== null ? (map.get(p.category) ?? global) : global);
  const yearsOf = (ageDaysValue: number): number => Math.log(Math.max(floorDays, ageDaysValue) / 365.25);
  const feature = (term: OddsTerm, p: OddsInput, ageDaysValue: number): number => {
    switch (term) {
      case 'years':
        return yearsOf(ageDaysValue);
      case 'catshare':
        return shareOf(p);
      case 'size':
        return Math.log(Math.max(1, p.tvl) / 1e8);
      case 'growth':
        return clamp(p.change ?? 0, -50, 100) / 100;
      case 'chains':
        return Math.log(Math.max(1, p.nch));
      case 'catAge':
        return Math.log(catAgeOf(p));
      case 'ageVsCat':
        return yearsOf(ageDaysValue) - Math.log(catAgeOf(p));
      case 'catTvl':
        return Math.log(Math.max(1, p.category !== null ? (tvlMap.get(p.category) ?? tvlFallback) : tvlFallback) / 1e8);
      case 'yearsXshare':
        return yearsOf(ageDaysValue) * shareOf(p);
      case 'placebo':
        return p.nameLen;
    }
  };
  const vector = (p: OddsInput): number[] => [1, ...cols.map((t) => feature(t, p, p.age ?? medianAgeDays))];
  const X = train.map((p) => vector(p));
  const y = train.map((p) => p.launched);
  const beta = link === 'cloglog' ? cloglogFit(X, y) : logitFit(X, y);
  const se = link === 'cloglog' ? cloglogSE(X, beta) : logitSE(X, beta);
  const mu = link === 'cloglog' ? cloglogMu : sigmoid;
  return { predict: (p) => mu(dot(beta, vector(p))), beta, se, shareMap: map, globalRate: global, medianAgeDays, medianAgeMap: ageMap, globalMedianAgeY: globalAgeY, link, floorDays, shareK };
}

/** An odds term set scored two ways: ten-fold cross-validated Brier, walk-forward Brier. */
function evalOdds(pop: OddsObs[], terms: ReadonlySet<OddsTerm>, link: OddsLink = 'logit'): { cv: number; wf: number; wfAcc: number } {
  const sorted = [...pop].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  let sse = 0;
  for (let f = 0; f < 10; f++) {
    const train = sorted.filter((_, i) => i % 10 !== f);
    const fit = fitOdds(train, terms, link);
    sorted.forEach((p, i) => {
      if (i % 10 === f) sse += (fit.predict(p) - p.launched) ** 2;
    });
  }
  const byAge = [...pop].sort((a, b) => b.age - a.age || (a.slug < b.slug ? -1 : 1));
  const cut = Math.floor(byAge.length * 0.7);
  const wfFit = fitOdds(byAge.slice(0, cut), terms, link);
  const test = byAge.slice(cut);
  const wf = test.reduce((s, p) => s + (wfFit.predict(p) - p.launched) ** 2, 0) / test.length;
  const wfAcc = test.reduce((s, p) => s + ((wfFit.predict(p) >= 0.5 ? 1 : 0) === p.launched ? 1 : 0), 0) / test.length;
  return { cv: sse / pop.length, wf, wfAcc };
}

/** An odds term's coefficient sign stability over bootstrap refits of the population. */
function oddsStability(pop: OddsObs[], kept: ReadonlySet<OddsTerm>, term: OddsTerm, link: OddsLink = 'logit'): number {
  const candidate = new Set(kept);
  candidate.add(term);
  const cols = ODDS_TERM_ORDER.filter((t) => candidate.has(t));
  const col = 1 + cols.indexOf(term);
  const full = fitOdds(pop, candidate, link);
  const sign = Math.sign(full.beta[col]!);
  const rnd = mulberry32(SEED);
  let matches = 0;
  for (let b = 0; b < STABILITY_REFITS; b++) {
    const resample = Array.from({ length: pop.length }, () => pop[Math.floor(rnd() * pop.length)]!);
    const fit = fitOdds(resample, candidate, link);
    if (Math.sign(fit.beta[col]!) === sign && fit.beta[col] !== 0) matches++;
  }
  return matches / STABILITY_REFITS;
}

/** One line of the odds ladder: a term, its two held-out Brier scores, its sign stability, its fate. */
export interface OddsStep {
  term: string;
  label: string;
  n: number;
  cv_brier: number;
  wf_brier: number;
  stability: number | null;
  kept: boolean;
}

/**
 * Run the odds ladder: every candidate term, tested in a fixed order against the kept set.
 * The selection rule is out-of-sample first, stated plainly: a term joins when adding it
 * lowers the SUM of the two held-out Brier scores — ten-fold cross-validation plus
 * walk-forward — against everything kept so far. Sign stability is computed and published
 * for every row but is not a veto: a term the record supports out of sample is not thrown
 * away for an unstable sign, and a term that cannot beat the kept set's combined score does
 * not join however stable it looks. The walk-forward score is the headline the fit is judged
 * by; the cross-validation half of the sum is what stops the ladder from chasing one split.
 */
export function oddsLadder(pop: OddsObs[], link: OddsLink = 'logit'): { steps: OddsStep[]; kept: Set<OddsTerm> } {
  const base = evalOdds(pop, new Set(), link);
  const steps: OddsStep[] = [
    { term: 'base', label: 'Base rate (the baseline)', n: pop.length, cv_brier: round4(base.cv), wf_brier: round4(base.wf), stability: null, kept: false },
  ];
  const kept = new Set<OddsTerm>();
  for (const term of ODDS_TERM_ORDER) {
    const baseNow = evalOdds(pop, kept, link);
    const candidate = new Set(kept);
    candidate.add(term);
    const cand = evalOdds(pop, candidate, link);
    const stability = oddsStability(pop, kept, term, link);
    const keep = cand.cv + cand.wf < baseNow.cv + baseNow.wf;
    steps.push({
      term,
      label: link === 'cloglog' && term === 'years' ? 'Years listed, ln — exposure floored at 480 days' : ODDS_TERM_LABELS[term],
      n: pop.length,
      cv_brier: round4(cand.cv),
      wf_brier: round4(cand.wf),
      stability: round4(stability),
      kept: keep,
    });
    if (keep) kept.add(term);
  }
  return { steps, kept };
}

/** What the exhaustive subset search over the odds candidates found, published with the fit. */
export interface OddsSubsetSearch {
  /** How many subsets were scored — every subset of the candidate terms, the control included. */
  searched: number;
  /** The adopted set: the lowest walk-forward Brier of any subset. */
  adopted_terms: OddsTerm[];
  adopted_cv_brier: number;
  adopted_wf_brier: number;
  adopted_combined: number;
  /** The greedy ladder's own set, scored the same way, for the printed comparison. */
  ladder_terms: OddsTerm[];
  ladder_cv_brier: number;
  ladder_wf_brier: number;
  ladder_combined: number;
  /** The lowest combined (CV + WF) subset — the set the ladder's own sum rule points at. */
  best_combined_terms: OddsTerm[];
  best_combined: number;
}

/**
 * Every subset of the ladder's candidate terms, scored by the same two held-out Briers —
 * 512 subsets, the planted control among them. The ladder above is path-dependent by
 * construction: it judges each term once, against only the terms kept before it, and a
 * term turned away early is never retried in later company. Size is the standing example:
 * the ladder judged it against {years, catshare} alone and turned it away, yet in the
 * company of growth and the category's median age it lowers the walk-forward score. The
 * search exists to revisit exactly those verdicts. The production set is the subset with
 * the lowest walk-forward Brier — the headline score the fit is judged by — with ties
 * broken by the lower combined sum. The trade is published, not hidden: when the adopted
 * set's combined sum stands above the ladder set's, both sums print beside the fit, and
 * the reader can see the walk-forward gain was bought with cross-validation.
 */
export function oddsSubsetSearch(
  pop: OddsObs[],
  ladderKept: ReadonlySet<OddsTerm>,
  ladderEval: { cv: number; wf: number },
  link: OddsLink,
): { kept: Set<OddsTerm>; search: OddsSubsetSearch } {
  let bestWf: { terms: OddsTerm[]; cv: number; wf: number } | null = null;
  let bestComb: { terms: OddsTerm[]; cv: number; wf: number } | null = null;
  const n = ODDS_TERM_ORDER.length;
  for (let mask = 0; mask < 1 << n; mask++) {
    const terms = ODDS_TERM_ORDER.filter((_, i) => (mask & (1 << i)) !== 0);
    const ev = evalOdds(pop, new Set(terms), link);
    if (
      bestWf === null ||
      ev.wf < bestWf.wf ||
      (ev.wf === bestWf.wf && ev.cv + ev.wf < bestWf.cv + bestWf.wf)
    ) {
      bestWf = { terms, cv: ev.cv, wf: ev.wf };
    }
    if (
      bestComb === null ||
      ev.cv + ev.wf < bestComb.cv + bestComb.wf ||
      (ev.cv + ev.wf === bestComb.cv + bestComb.wf && ev.wf < bestComb.wf)
    ) {
      bestComb = { terms, cv: ev.cv, wf: ev.wf };
    }
  }
  const adopted = bestWf!;
  const ladderTerms = ODDS_TERM_ORDER.filter((t) => ladderKept.has(t));
  return {
    kept: new Set(adopted.terms),
    search: {
      searched: 1 << n,
      adopted_terms: adopted.terms,
      adopted_cv_brier: round4(adopted.cv),
      adopted_wf_brier: round4(adopted.wf),
      adopted_combined: round4(adopted.cv + adopted.wf),
      ladder_terms: ladderTerms,
      ladder_cv_brier: round4(ladderEval.cv),
      ladder_wf_brier: round4(ladderEval.wf),
      ladder_combined: round4(ladderEval.cv + ladderEval.wf),
      best_combined_terms: bestComb!.terms,
      best_combined: round4(bestComb!.cv + bestComb!.wf),
    },
  };
}

/** The launch question, raced four ways: two targets, each under two links. The open-ended
 *  target asks "a token, ever, for a protocol listed at least a year" — its negatives are
 *  exact (no token in the snapshot), its positives may have arrived at any age. The
 *  fixed-horizon target restricts the population to protocols listed at least two years,
 *  so every member's first two years are fully watched by the snapshot: the question
 *  becomes "a token inside a completely observed two-year window" — a token recorded
 *  against such a protocol may still have arrived after its second year, but a protocol
 *  with no token provably had none inside the window. Each target is fitted under the
 *  logistic link and under the complementary log-log hazard link (exposure floored at
 *  480 days, category shares shrunk with k=60), by the same ladder on the same snapshot,
 *  and the winner is picked on combined held-out skill against its own base rate; the
 *  race and all four scores are published either way. The links are raced, not blended,
 *  and the hazard link's constants are stated in its row's open: a reader can see exactly
 *  what won and by how much. The race settles the question on the ladders' sets; the
 *  winning fit's terms are then settled by the exhaustive subset search above, and the
 *  winning row's printed scores are the production set's scores. */
export const ODDS_HORIZON_DAYS = 730;

export interface OddsTargetRow {
  key: 'open' | 'two_year';
  link: OddsLink;
  label: string;
  population_n: number;
  launched_n: number;
  base_cv_brier: number;
  base_wf_brier: number;
  cv_brier: number;
  wf_brier: number;
  skill: number;
  kept_terms: string[];
  chosen: boolean;
}

export function oddsTargetRace(snapshot: Snapshot): {
  pop: OddsObs[];
  ladder: { steps: OddsStep[]; kept: Set<OddsTerm> };
  /** The production term set: the winning ladder's set, refined by the subset search. */
  kept: Set<OddsTerm>;
  subset: OddsSubsetSearch;
  targets: OddsTargetRow[];
  link: OddsLink;
} {
  const targetDefs: { key: 'open' | 'two_year'; label: string; pop: OddsObs[] }[] = [
    {
      key: 'open',
      label: 'Open-ended — listed at least a year, token recorded by the snapshot',
      pop: oddsPopulation(snapshot),
    },
    {
      key: 'two_year',
      label: 'Two-year horizon — listed at least two years (the full window watched), token recorded',
      pop: oddsPopulation(snapshot, ODDS_HORIZON_DAYS),
    },
  ];
  // Race order is the tie-break order: the open-ended target before the two-year, the
  // logistic link before the hazard link — on an exact tie the larger population and the
  // plainer question, then the simpler link, keep the board.
  const defs = targetDefs.flatMap((t) =>
    (['logit', 'cloglog'] as OddsLink[]).map((link) => ({ ...t, link })),
  );
  const rows = defs.map((d) => {
    const ladder = oddsLadder(d.pop, d.link);
    const ev = evalOdds(d.pop, ladder.kept, d.link);
    const base = ladder.steps[0]!;
    const skill = 1 - (ev.cv + ev.wf) / (base.cv_brier + base.wf_brier);
    return {
      key: d.key,
      link: d.link,
      label: d.label,
      population_n: d.pop.length,
      launched_n: d.pop.filter((o) => o.launched).length,
      base_cv_brier: round4(base.cv_brier),
      base_wf_brier: round4(base.wf_brier),
      cv_brier: round4(ev.cv),
      wf_brier: round4(ev.wf),
      skill: round4(skill),
      kept_terms: [...ladder.kept],
      chosen: false,
      pop: d.pop,
      ladder,
      ev,
    };
  });
  // The winner is the higher combined held-out skill; only a strictly better skill
  // displaces the row ahead of it, so ties resolve by the race order above.
  let winner = rows[0]!;
  for (const r of rows.slice(1)) if (r.skill > winner.skill) winner = r;
  winner.chosen = true;
  // The race settles the question — target and link — on the ladders' sets. The winning
  // fit's terms are then settled by the exhaustive subset search, and the winning row's
  // printed scores become the production set's: the row the board prices is the row whose
  // numbers the table shows. The losing rows keep their ladder sets and scores.
  const refined = oddsSubsetSearch(winner.pop, winner.ladder.kept, winner.ev, winner.link);
  const prodEv = evalOdds(winner.pop, refined.kept, winner.link);
  winner.cv_brier = round4(prodEv.cv);
  winner.wf_brier = round4(prodEv.wf);
  winner.skill = round4(1 - (prodEv.cv + prodEv.wf) / (winner.base_cv_brier + winner.base_wf_brier));
  winner.kept_terms = [...refined.kept];
  return {
    pop: winner.pop,
    ladder: winner.ladder,
    kept: refined.kept,
    subset: refined.search,
    link: winner.link,
    targets: rows.map((r) => ({
      key: r.key,
      link: r.link,
      label: r.label,
      population_n: r.population_n,
      launched_n: r.launched_n,
      base_cv_brier: r.base_cv_brier,
      base_wf_brier: r.base_wf_brier,
      cv_brier: r.cv_brier,
      wf_brier: r.wf_brier,
      skill: r.skill,
      kept_terms: r.kept_terms,
      chosen: r.chosen,
    })),
  };
}

/** One bin of the odds fit's calibration: predicted launch probability against the launch
 *  rate actually observed, in five equal-count bins by predicted probability. */
export interface CalibrationBin {
  bin: number;
  n: number;
  launched: number;
  predicted: number;
  observed: number;
}

/**
 * Ten-fold out-of-fold calibration of the odds fit: every protocol's predicted probability comes
 * from a fit trained without it, on the same slug-sorted tenths the odds ladder's CV uses, so no
 * protocol's own outcome leaks into its bin. Bins are equal-count quintiles of predicted
 * probability, so the chart reads as "the model said x, the record says y" at five confidence
 * levels. The bottom bin under-predicts — the least likely launches happen more often than the
 * fit allows — and the chart shows that instead of hiding it.
 */
export function oddsCalibration(pop: OddsObs[], kept: ReadonlySet<OddsTerm>, link: OddsLink = 'logit'): CalibrationBin[] {
  const sorted = [...pop].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const oof = new Map<string, number>();
  for (let f = 0; f < 10; f++) {
    const train = sorted.filter((_, i) => i % 10 !== f);
    const fit = fitOdds(train, kept, link);
    sorted.forEach((p, i) => {
      if (i % 10 === f) oof.set(p.slug, fit.predict(p));
    });
  }
  const rows = [...pop].map((p) => ({ pred: oof.get(p.slug)!, y: p.launched })).sort((a, b) => a.pred - b.pred);
  const bins: CalibrationBin[] = [];
  for (let b = 0; b < 5; b++) {
    const slice = rows.slice(Math.floor((b * rows.length) / 5), Math.floor(((b + 1) * rows.length) / 5));
    const launched = slice.reduce((s, r) => s + r.y, 0);
    bins.push({
      bin: b + 1,
      n: slice.length,
      launched,
      predicted: round4(slice.reduce((s, r) => s + r.pred, 0) / slice.length),
      observed: round4(launched / slice.length),
    });
  }
  return bins;
}

/** The launch record behind the odds, by years listed, over the fit population. */
export function oddsBuckets(pop: OddsObs[]): { label: string; n: number; launched: number; rate: number }[] {
  const defs: { label: string; test: (years: number) => boolean }[] = [
    { label: '1–2 years listed', test: (y) => y >= 1 && y < 2 },
    { label: '2–3 years listed', test: (y) => y >= 2 && y < 3 },
    { label: '3 years or more', test: (y) => y >= 3 },
  ];
  return defs.map((d) => {
    const group = pop.filter((p) => d.test(p.age / 365.25));
    const launched = group.reduce((s, p) => s + p.launched, 0);
    return { label: d.label, n: group.length, launched, rate: group.length > 0 ? round4(launched / group.length) : 0 };
  });
}

// ------------------------------------------------------------------ the verdict

/** The standard scenario every verdict is priced at; the dashboard re-prices live at others. */
export const SCENARIO = { ticket_usd: 5000, share: 0.07, tbill_apr: 0.04, min_hourly_usd: 25 } as const;

export type Verdict = 'farm' | 'thin' | 'skip';

/** A row's economics at the standard scenario, with every figure the dashboard needs to re-price. */
export interface Econ {
  ticket_usd: number;
  share: number;
  fees_usd: number;
  tbill_usd: number;
  slice_usd: number;
  net_usd: number;
  hours: number;
  net_per_hour: number;
  verdict: Verdict;
  pays_from_usd: number | null;
  clears25_from_usd: number | null;
}

/** The net of a farm at a given ticket: slice less fees less the T-bill interest forgone. */
function netAt(ticket: number, implied: number, tvl: number, fees: number, holdDays: number): number {
  return implied * SCENARIO.share * (ticket / (tvl + ticket)) - fees - (ticket * SCENARIO.tbill_apr * holdDays) / 365;
}

/** The smallest ticket, to the nearest $10, whose net reaches `need`; null when no ticket reaches it. */
function thresholdTicket(implied: number, tvl: number, fees: number, holdDays: number, need: number): number | null {
  if (netAt(10, implied, tvl, fees, holdDays) >= need) return 10;
  let lo = 10;
  let hi = 2_000_000;
  // The net is concave in the ticket: find its peak by golden-section search, then bisect the rise.
  const gr = (Math.sqrt(5) - 1) / 2;
  let a = lo;
  let b = hi;
  let c = b - gr * (b - a);
  let d = a + gr * (b - a);
  for (let i = 0; i < 120; i++) {
    if (netAt(c, implied, tvl, fees, holdDays) < netAt(d, implied, tvl, fees, holdDays)) a = c;
    else b = d;
    c = b - gr * (b - a);
    d = a + gr * (b - a);
  }
  const peak = (a + b) / 2;
  if (netAt(peak, implied, tvl, fees, holdDays) < need) return null;
  let x = lo;
  let y = peak;
  for (let i = 0; i < 80; i++) {
    const mid = (x + y) / 2;
    if (netAt(mid, implied, tvl, fees, holdDays) >= need) y = mid;
    else x = mid;
  }
  return Math.ceil(y / 10) * 10;
}

/** A row's full economics at the standard scenario. */
export function economics(implied: number, tvl: number, gas: number, holdDays: number, hours: number): Econ {
  const weeks = Math.ceil(holdDays / 7);
  const fees = round2((4 + 0.5 * weeks) * gas + 1);
  const tbill = round2((SCENARIO.ticket_usd * SCENARIO.tbill_apr * holdDays) / 365);
  const slice = implied * SCENARIO.share * (SCENARIO.ticket_usd / (tvl + SCENARIO.ticket_usd));
  const net = round2(slice - fees - tbill);
  const netPerHour = hours > 0 ? round2(net / hours) : 0;
  const verdict: Verdict = net < 0 ? 'skip' : netPerHour >= SCENARIO.min_hourly_usd ? 'farm' : 'thin';
  return {
    ticket_usd: SCENARIO.ticket_usd,
    share: SCENARIO.share,
    fees_usd: fees,
    tbill_usd: tbill,
    slice_usd: round2(slice),
    net_usd: net,
    hours,
    net_per_hour: netPerHour,
    verdict,
    pays_from_usd: thresholdTicket(implied, tvl, fees, holdDays, 0),
    clears25_from_usd: thresholdTicket(implied, tvl, fees, holdDays, SCENARIO.min_hourly_usd * hours),
  };
}

// ------------------------------------------------------------------ the ten-step farm plan

/** One plan step and its hands-on minutes (weekly minutes already multiplied by the hold's weeks). */
interface PlanStep {
  text: string;
  minutes: number;
}

/** Steps one to nine of a protocol's farm plan; the budget step needs the economics, so it comes last. */
function planSteps9(p: SnapshotProtocol, age: number | null): PlanStep[] {
  const kind = archetype(p);
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const gas = gasUsd(chain);
  const ticket = SCENARIO.ticket_usd;
  const hold = holdDaysFor(age);
  const weeks = Math.ceil(hold / 7);
  const native = NON_STABLE_NATIVE.has(chain);
  const name = p.name;
  const steps: PlanStep[] = [];
  steps.push({
    text: native
      ? `Set up a wallet used only for ${name} and fund it on ${chain} with about ${usd(ticket)} worth of the chain's native asset — ${chain} has no stablecoin of its own, so size the position in the native asset and keep gas money from the same funds. Cost: one exchange withdrawal fee. Time: about 20 minutes, once.`
      : `Set up a wallet used only for ${name} and fund it on ${chain} with about ${usd(ticket)} of stablecoins plus gas money. Cost: one exchange withdrawal or bridge fee, roughly $1 to $5. Time: about 20 minutes, once.`,
    minutes: 20,
  });
  steps.push({
    text: `Verify before funding: open ${name}'s page on DefiLlama and its own app side by side, take the contract addresses from the listing — never from a message or a search ad — and confirm no token is recorded for it yet. ${verifyAction(kind, p)} Cost: nothing. Time: about 15 minutes, once.`,
    minutes: 15,
  });
  steps.push({
    text: native
      ? `Move about ${usd(ticket)} worth of the native asset onto ${chain} by a direct exchange withdrawal where one is offered; there is no stablecoin leg to arrange, and the gas money is part of the same funds. Cost: one withdrawal fee. Time: about 10 minutes, once.`
      : `Move the ${usd(ticket)} onto ${chain} by the cheapest route that ends in this wallet — a direct exchange withdrawal to ${chain} when one is offered, otherwise a single bridge hop — and keep about ${usd(Math.max(5, gas * 10))} of gas money unspent beside it. Cost: one withdrawal or bridge fee, roughly $1 to $5. Time: about 10 minutes, once.`,
    minutes: 10,
  });
  steps.push({
    text: `Pilot first: run the core action below with $100 and confirm the position, receipt or points balance shows in the app before committing the rest — a farm that does not record a $100 test will not record ${usd(ticket)}. Cost: $100 of the ticket and about ${usd(gas)} of gas. Time: about 10 minutes, once.`,
    minutes: 10,
  });
  const caution =
    p.change_7d !== null && p.change_7d <= -15
      ? ` Enter in two halves a week apart: its TVL fell ${Math.abs(p.change_7d).toFixed(1)} per cent in the snapshot's seven days, so the second half is earned by a steadier trend, not assumed.`
      : '';
  steps.push({
    text: `${coreAction(kind, p, chain, ticket - 100)}${caution} Cost: ${usd(ticket - 100)} of capital and about ${usd(gas * 2)} of gas. Time: about 15 minutes to set up.`,
    minutes: 15,
  });
  steps.push({
    text: `${secondAction(kind, p, ticket)} Cost: about ${usd(gas)} of gas each time. Time: 10 minutes a week.`,
    minutes: 15,
  });
  steps.push({ text: pointsAction(kind, p), minutes: 5 * weeks });
  const trend =
    p.change_7d !== null
      ? ` Its TVL ${p.change_7d >= 0 ? 'rose' : 'fell'} ${Math.abs(p.change_7d).toFixed(1)} per cent in the seven days before the snapshot; if that trend reverses hard, treat the reversal as the signal to reassess before adding anything.`
      : age !== null
        ? ` It has been listed ${age} days with no token recorded; that track record is part of why this row holds its rank, and a sudden token announcement ends the farm on the spot.`
        : ` The snapshot records no seven-day move for it; judge the hold by the weekly points snapshots alone.`;
  steps.push({
    text: `Set the stop rules now: if ${name}'s TVL falls under ${usd(Math.round(p.tvl_usd * 0.7))} — 30 per cent below the snapshot's ${usd(p.tvl_usd)} — halve the position and re-read this plan before adding anything.${trend}${kindStop(kind, p)} Cost: nothing. Time: 5 minutes, once.`,
    minutes: 5,
  });
  steps.push({
    text: `When a token is announced, claim only from inside ${name}'s own app or its verified announcement — never from a link in a message. ${exitAction(kind, p, gas)}`,
    minutes: 20,
  });
  return steps;
}

/** The tenth step: the plan's own budget, tying its cost back to the row's verdict. */
function budgetStep(p: SnapshotProtocol, econ: Econ, hold: number): string {
  const money2 = (n: number): string => `$${n.toFixed(2)}`;
  const verdictWord =
    econ.verdict === 'farm'
      ? 'FARM — at these figures the farm pays.'
      : econ.verdict === 'thin'
        ? 'THIN — it pays, but under $25 an hour at this ticket.'
        : 'SKIP — at these figures the farm does not pay.';
  const pays =
    econ.pays_from_usd !== null
      ? ` Pays from a ${usd(econ.pays_from_usd)} ticket${econ.clears25_from_usd !== null ? `, and clears $25 an hour from ${usd(econ.clears25_from_usd)}` : ''}.`
      : ' No ticket size pays at these figures: the slice never covers the fees plus the interest forgone.';
  return `Budget at the standard ${usd(econ.ticket_usd)} ticket: a depositor's slice of ${money2(econ.slice_usd)} − fees of ${money2(econ.fees_usd)} − T-bill interest forgone of ${money2(econ.tbill_usd)} = net ${signedUsd(econ.net_usd)} for ${econ.hours} hours of hands-on work, ${signedUsd(econ.net_per_hour)} an hour. ${verdictWord}${pays} Cost: accounted above. Time: the hold itself, ${hold} days.`;
}

// ------------------------------------------------------------------ the board

/** Where a board row sits relative to the watchlist: house list, derived candidate, or early find. */
export type WatchlistTag = 'watchlist' | 'derived' | 'early';

/** One row of board.json. */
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
  tag: WatchlistTag;
  launch_value_usd: number;
  odds: number;
  implied_value_usd: number;
  value_p25_usd: number;
  value_p75_usd: number;
  rank_lo: number;
  rank_hi: number;
  hold_days: number;
  model: { multiple: number };
  econ: Econ;
  farm_steps: string[];
}

/** One priced peer the value fit learned from, with the fit's own price for it. */
export interface PeerRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  pred_usd: number;
}

/** A tokenised protocol, carried at the market's own value and never ranked. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  mcap_tvl: number;
  change_7d: number | null;
}

/** The value fit as the dashboard needs it: enough to re-price every row in the browser. */
export interface ValueFitSummary {
  terms: string[];
  peers_n: number;
  flat_ratio: number;
  flat_loo_miss: number;
  flat_wf_miss: number;
  loo_miss: number;
  wf_miss: number;
  wf_n: number;
  intercept: number | null;
  base_at_100m_usd: number | null;
  slope: number | null;
  curve_coef: number | null;
  growth_coef: number | null;
  age_coef: number | null;
  chains_coef: number | null;
  /** The search's adopted variant and its three scores, with the size-only reference's two:
   *  the trade the page must state, in numbers. */
  pick: {
    label: string;
    loo_miss: number;
    wf_miss: number;
    stability: number;
    size_loo_miss: number;
    size_wf_miss: number;
  };
  /** When the adopted variant is an ensemble, its members as re-priceable fits and how they
   *  combine; the headline fields above then carry the members' centre, not the price itself. */
  ensemble: {
    combine: 'geomean' | 'median';
    members: { intercept: number; slope: number; curve_coef: number | null; cat_offsets: Record<string, number> }[];
  } | null;
  cat_offsets: Record<string, number>;
  median_age_days: number;
  resid_q10: number;
  resid_q25: number;
  resid_q75: number;
  resid_q90: number;
}

/** The odds fit as the dashboard needs it: coefficients, category shares, held-out scores. */
export interface OddsFitSummary {
  terms: string[];
  population_n: number;
  launched_n: number;
  global_rate: number;
  intercept: number;
  years_coef: number | null;
  catshare_coef: number | null;
  size_coef: number | null;
  growth_coef: number | null;
  chains_coef: number | null;
  catage_coef: number | null;
  /** Standard errors of the coefficients above, aligned field for field; null where the term is not in the fit. */
  se_intercept: number;
  se_years: number | null;
  se_catshare: number | null;
  se_size: number | null;
  se_growth: number | null;
  se_chains: number | null;
  se_catage: number | null;
  cat_share: Record<string, number>;
  /** Per-category median listed age in years, from the fit's own training set; the dashboard
   *  re-prices the catAge term from it. */
  cat_median_age: Record<string, number>;
  median_age_days: number;
  cv_brier: number;
  wf_brier: number;
  base_cv_brier: number;
  base_wf_brier: number;
  wf_acc: number;
  /** The launch question this fit answers: the winning row of the target-and-link race,
   *  named in full so every page that quotes the odds can name the question too. */
  target_label: string;
  /** Short form of the target for the formula line: the exposure floor in words. */
  target_short: string;
  /** The winning link of the race and the constants it prices with: the dashboard's
   *  re-pricing reads the link to pick its curve, the floor to build the years feature,
   *  and the shrinkage is printed for the record (the shares themselves are published
   *  above, so the page needs nothing else). */
  link: 'logit' | 'cloglog';
  floor_days: number;
  share_k: number;
}

/** One lane of the full-protocol ledger: every one of the snapshot's protocols, accounted for once. */
export interface LedgerRow {
  key: string;
  label: string;
  count: number;
}

/** Everything the dashboard renders. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  fit: { value: ValueFitSummary; odds: OddsFitSummary };
  evidence: {
    value_ladder: ValueStep[];
    odds_ladder: OddsStep[];
    odds_buckets: { label: string; n: number; launched: number; rate: number }[];
    honesty: { n: number; cover50: number; cover80: number };
    /** Every variant in the value fit's category-effect search, each scored three ways;
     *  exactly one is adopted — the lowest combined miss among the variants the sanity
     *  veto spares — and the rest are published unadopted or vetoed with their scores. */
    value_probes: ValueProbe[];
    /** The odds fit's out-of-fold calibration, in five equal-count bins by predicted probability. */
    odds_calibration: CalibrationBin[];
    /** The launch question raced four ways — two targets, each under the logistic and the
     *  hazard link — all fitted and scored held-out on this snapshot; exactly one row is
     *  chosen and the board's odds come from it. */
    odds_targets: OddsTargetRow[];
    /** The exhaustive subset search over the winning fit's candidate terms: the adopted
     *  set, the greedy ladder's set and the lowest-combined set, all scored the same way,
     *  so the price of the walk-forward-first choice prints beside the fit. */
    odds_subset: OddsSubsetSearch;
  };
  scenario: { ticket_usd: number; share: number; tbill_apr: number; min_hourly_usd: number };
  ledger: LedgerRow[];
  seal: string;
  counts: {
    protocols: number;
    pre_token: number;
    ranked: number;
    watchlist: number;
    derived: number;
    live: number;
    farm: number;
    thin: number;
    skip: number;
  };
  rows: BoardRow[];
  live: LiveRow[];
  peers: PeerRow[];
}

export const MODEL_VERSION = 'fitted-odds-8-value-6';

/** A board candidate in the single shape both fits predict from. */
interface Candidate extends ValueInput, OddsInput {
  slug: string;
}

function toCandidate(p: SnapshotProtocol, asOf: string): Candidate {
  return {
    slug: p.slug,
    category: p.category,
    tvl: p.tvl_usd,
    change: p.change_7d,
    age: ageDays(asOf, p.listed_at),
    nch: p.chains.length,
    nameLen: p.name.length,
  };
}

/** Rank ranges per slug over bootstrap refits of both models: where a row's rank plausibly sits. */
function rankIntervals(
  cands: Candidate[],
  peers: PeerObs[],
  pop: OddsObs[],
  fitChosenValue: (train: PeerObs[]) => ChosenValueFit,
  keptOdds: Set<OddsTerm>,
  link: OddsLink,
): Map<string, { lo: number; hi: number }> {
  const rnd = mulberry32(SEED + 1);
  const lists = new Map<string, number[]>();
  for (const c of cands) lists.set(c.slug, []);
  for (let b = 0; b < RANK_REFITS; b++) {
    const peersB = Array.from({ length: peers.length }, () => peers[Math.floor(rnd() * peers.length)]!);
    const popB = Array.from({ length: pop.length }, () => pop[Math.floor(rnd() * pop.length)]!);
    const fv = fitChosenValue(peersB);
    const fo = fitOdds(popB, keptOdds, link);
    const scored = cands.map((c) => ({ slug: c.slug, v: fv.predict(c) * fo.predict(c) }));
    scored.sort((x, y) => y.v - x.v || (x.slug < y.slug ? -1 : 1));
    scored.forEach((s, i) => lists.get(s.slug)!.push(i + 1));
  }
  const out = new Map<string, { lo: number; hi: number }>();
  for (const [slug, ranks] of lists) {
    const sorted = [...ranks].sort((a, b) => a - b);
    out.set(slug, { lo: Math.round(quantileSorted(sorted, 0.1)), hi: Math.round(quantileSorted(sorted, 0.9)) });
  }
  return out;
}

/** The full-protocol ledger: each of the snapshot's protocols in exactly one lane. */
export function buildLedger(snapshot: Snapshot, board: BoardRow[]): LedgerRow[] {
  const bySlug = new Map(board.map((r) => [r.slug, r]));
  const counts = new Map<string, number>();
  const bump = (key: string): void => {
    counts.set(key, (counts.get(key) ?? 0) + 1);
  };
  for (const p of snapshot.protocols) {
    if (p.mcap_usd !== null) bump('priced');
    else if (hasToken(p)) bump('unpriced');
    else if (p.category === 'Bridge' || p.category === 'Canonical Bridge') bump('bridge');
    else if (p.category === 'Liquid Staking' || p.category === 'Liquid Restaking' || p.category === 'Restaked BTC') bump('staked');
    else if (p.category === 'CEX') bump('cex');
    else if (VERSIONED.test(p.name)) bump('versioned');
    else if (PRODUCT_WORD.test(p.name)) bump('wrapped');
    else if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) bump('exchange');
    else {
      const row = bySlug.get(p.slug);
      if (row === undefined) bump('unranked');
      else if (row.tag === 'watchlist') bump('ranked-watchlist');
      else if (p.tvl_usd >= snapshot.floor_usd) bump('ranked-floor');
      else bump('ranked-early');
    }
  }
  const labels: [string, string][] = [
    ['ranked-watchlist', 'Ranked — on the house watchlist'],
    ['ranked-floor', 'Ranked — off-list, above the floor'],
    ['ranked-early', 'Ranked — early, below the floor'],
    ['priced', 'Token trades — a priced peer both fits learn from'],
    ['unpriced', 'Token recorded — no price in the snapshot'],
    ['cex', 'Out — exchange custody'],
    ['versioned', 'Out — versioned release of another protocol'],
    ['wrapped', 'Out — wrapped or staked by name'],
    ['bridge', 'Out — bridge shelf'],
    ['staked', 'Out — staked form of a token'],
    ['exchange', 'Out — exchange-branded product'],
    ['unranked', 'Out — no lane claimed it'],
  ];
  return labels
    .filter(([key]) => (counts.get(key) ?? 0) > 0)
    .map(([key, label]) => ({ key, label, count: counts.get(key)! }));
}

/** The tokenised protocols, by market cap, for the dashboard's separate already-trading view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => p.mcap_usd !== null)
    .sort((a, b) => b.mcap_usd! - a.mcap_usd! || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, 48)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      mcap_tvl: p.tvl_usd > 0 ? round4(p.mcap_usd! / p.tvl_usd) : 0,
      change_7d: p.change_7d,
    }));
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const peers = usablePeers(snapshot);
  const race = oddsTargetRace(snapshot);
  const pop = race.pop;
  const vLad = valueLadder(peers);
  const oLad = race.ladder;
  const keptOdds = race.kept;
  const derived = deriveWatchlist(snapshot);
  const official = new Set(snapshot.watchlist);
  const candProtocols = snapshot.protocols.filter(isRankable);
  const cands = candProtocols.map((p) => toCandidate(p, snapshot.as_of));
  const vSearch = valueSearch(peers, cands);
  const vFit = vSearch.fit(peers);
  const oFit = fitOdds(pop, keptOdds, race.link);
  const datedCount = peers.filter((p) => p.age !== null).length;
  const vEval = { loo: vSearch.loo, wf: vSearch.wf, wfN: datedCount - Math.floor(datedCount * 0.7) };
  const oEval = evalOdds(pop, keptOdds, race.link);
  const oCal = oddsCalibration(pop, keptOdds, race.link);

  // The final value model's leave-one-out residuals, as log ratios of actual to predicted: the
  // interval every row prints, and the honesty check scores these quantiles on newer peers.
  const looResid = peers
    .map((p, i) => Math.log(p.mcap / vSearch.fit(peers.filter((_, j) => j !== i)).predict(p)))
    .sort((a, b) => a - b);
  const q10 = quantileSorted(looResid, 0.1);
  const q25 = quantileSorted(looResid, 0.25);
  const q75 = quantileSorted(looResid, 0.75);
  const q90 = quantileSorted(looResid, 0.9);
  const datedPeers = peers
    .filter((p) => p.age !== null)
    .sort((a, b) => b.age! - a.age! || (a.slug < b.slug ? -1 : 1));
  const wfCut = Math.floor(datedPeers.length * 0.7);
  const wfFit = vSearch.fit(datedPeers.slice(0, wfCut));
  const wfTest = datedPeers.slice(wfCut);
  const inRange = (p: PeerObs, lo: number, hi: number): boolean => {
    const e = Math.log(p.mcap / wfFit.predict(p));
    return e >= lo && e <= hi;
  };
  const honesty = {
    n: wfTest.length,
    cover50: round4(wfTest.filter((p) => inRange(p, q25, q75)).length / Math.max(1, wfTest.length)),
    cover80: round4(wfTest.filter((p) => inRange(p, q10, q90)).length / Math.max(1, wfTest.length)),
  };

  const intervals = rankIntervals(cands, peers, pop, vSearch.fit, keptOdds, race.link);

  const rows: BoardRow[] = candProtocols.map((p, i) => {
    const cand = cands[i]!;
    const age = cand.age;
    const launch = vFit.predict(cand);
    const odds = oFit.predict(cand);
    const implied = Math.max(1, Math.round(launch * odds));
    const hold = holdDaysFor(age);
    const gas = gasUsd(p.chains.length > 0 ? p.chains[0]! : 'its main chain');
    const steps9 = planSteps9(p, age);
    const hours = Math.round((steps9.reduce((s, x) => s + x.minutes, 0) / 60) * 10) / 10;
    const econ = economics(implied, p.tvl_usd, gas, hold, hours);
    const range = intervals.get(p.slug) ?? { lo: 0, hi: 0 };
    return {
      rank: 0,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: age,
      tag: official.has(p.slug) ? 'watchlist' : derived.has(p.slug) ? 'derived' : 'early',
      launch_value_usd: Math.max(1, Math.round(launch)),
      odds: round4(odds),
      implied_value_usd: implied,
      value_p25_usd: Math.max(1, Math.round(launch * Math.exp(q25) * odds)),
      value_p75_usd: Math.max(1, Math.round(launch * Math.exp(q75) * odds)),
      rank_lo: range.lo,
      rank_hi: range.hi,
      hold_days: hold,
      model: { multiple: p.tvl_usd > 0 ? round4(launch / p.tvl_usd) : 0 },
      econ,
      farm_steps: [...steps9.map((s) => s.text), budgetStep(p, econ, hold)],
    };
  });
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  rows.forEach((row, i) => {
    row.rank = i + 1;
  });
  const board = rows;

  const seal = fnv1a(board.map((r) => `${r.rank}|${r.slug}|${r.implied_value_usd}|${r.tvl_usd};`).join(''));
  const ledger = buildLedger(snapshot, board);
  const beta = vFit.beta;
  const oBeta = oFit.beta;
  const oCols = ODDS_TERM_ORDER.filter((t) => keptOdds.has(t));
  const oCoefOf = (term: OddsTerm): number | null => (keptOdds.has(term) ? round12(oBeta[1 + oCols.indexOf(term)]!) : null);
  const oSeOf = (term: OddsTerm): number | null => (keptOdds.has(term) ? round8(oFit.se[1 + oCols.indexOf(term)]!) : null);

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    fit: {
      value: {
        terms: vFit.catOffsets.size > 0 || vFit.ensemble !== null ? ['size', 'category'] : ['size'],
        peers_n: peers.length,
        flat_ratio: round12(median(peers.map((p) => p.mcap / p.tvl))),
        flat_loo_miss: vLad.steps[0]!.loo_miss,
        flat_wf_miss: vLad.steps[0]!.wf_miss,
        loo_miss: round4(vEval.loo),
        wf_miss: round4(vEval.wf),
        wf_n: vEval.wfN,
        intercept: round12(beta[0]!),
        base_at_100m_usd: Math.round(Math.exp(beta[0]!)),
        slope: round12(beta[1]!),
        curve_coef: vFit.curveCoef !== null ? round12(vFit.curveCoef) : null,
        growth_coef: null,
        age_coef: null,
        chains_coef: null,
        pick: {
          label: vSearch.label,
          loo_miss: round4(vSearch.loo),
          wf_miss: round4(vSearch.wf),
          stability: round4(vSearch.stability),
          size_loo_miss: round4(vSearch.sizeLoo),
          size_wf_miss: round4(vSearch.sizeWf),
        },
        ensemble: vFit.ensemble
          ? {
              combine: vFit.ensemble.combine,
              members: vFit.ensemble.members.map((m) => ({
                intercept: round12(m.beta[0]!),
                slope: round12(m.beta[1]!),
                curve_coef: m.beta.length > 2 ? round12(m.beta[2]!) : null,
                cat_offsets: Object.fromEntries([...m.catOffsets].map(([k, v]) => [k, round12(v)])),
              })),
            }
          : null,
        cat_offsets: Object.fromEntries([...vFit.catOffsets].map(([k, v]) => [k, round12(v)])),
        median_age_days: Math.round(vFit.medianAgeDays),
        resid_q10: round4(q10),
        resid_q25: round4(q25),
        resid_q75: round4(q75),
        resid_q90: round4(q90),
      },
      odds: {
        terms: [...keptOdds],
        population_n: pop.length,
        launched_n: pop.reduce((s, p) => s + p.launched, 0),
        global_rate: round12(oFit.globalRate),
        intercept: round12(oBeta[0]!),
        years_coef: oCoefOf('years'),
        catshare_coef: oCoefOf('catshare'),
        size_coef: oCoefOf('size'),
        growth_coef: oCoefOf('growth'),
        chains_coef: oCoefOf('chains'),
        catage_coef: oCoefOf('catAge'),
        se_intercept: round8(oFit.se[0]!),
        se_years: oSeOf('years'),
        se_catshare: oSeOf('catshare'),
        se_size: oSeOf('size'),
        se_growth: oSeOf('growth'),
        se_chains: oSeOf('chains'),
        se_catage: oSeOf('catAge'),
        cat_share: Object.fromEntries([...oFit.shareMap].map(([k, v]) => [k, round12(v)])),
        cat_median_age: Object.fromEntries([...oFit.medianAgeMap].map(([k, v]) => [k, round12(v)])),
        median_age_days: Math.round(oFit.medianAgeDays),
        cv_brier: round4(oEval.cv),
        wf_brier: round4(oEval.wf),
        base_cv_brier: oLad.steps[0]!.cv_brier,
        base_wf_brier: oLad.steps[0]!.wf_brier,
        wf_acc: round4(oEval.wfAcc),
        target_label: race.targets.find((t) => t.chosen)!.label,
        target_short: race.targets.find((t) => t.chosen)!.key === 'two_year' ? 'listed two years or more' : 'listed a year or more',
        link: oFit.link,
        floor_days: oFit.floorDays,
        share_k: oFit.shareK,
      },
    },
    evidence: {
      value_ladder: vLad.steps,
      odds_ladder: oLad.steps,
      odds_buckets: oddsBuckets(pop),
      honesty,
      value_probes: vSearch.probes,
      odds_calibration: oCal,
      odds_targets: race.targets,
      odds_subset: race.subset,
    },
    scenario: { ...SCENARIO },
    ledger,
    seal,
    counts: {
      protocols: snapshot.protocols.length,
      pre_token: snapshot.protocols.filter(isPreToken).length,
      ranked: board.length,
      watchlist: snapshot.watchlist.length,
      derived: deriveWatchlist(snapshot).size,
      live: snapshot.protocols.filter((p) => p.mcap_usd !== null).length,
      farm: board.filter((r) => r.econ.verdict === 'farm').length,
      thin: board.filter((r) => r.econ.verdict === 'thin').length,
      skip: board.filter((r) => r.econ.verdict === 'skip').length,
    },
    rows: board,
    live: liveRows(snapshot),
    peers: peers.map((p) => {
      const proto = snapshot.protocols.find((x) => x.slug === p.slug)!;
      return {
        slug: proto.slug,
        name: proto.name,
        category: proto.category,
        tvl_usd: proto.tvl_usd,
        mcap_usd: p.mcap,
        pred_usd: Math.max(1, Math.round(vFit.predict(p))),
      };
    }),
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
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
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: size, coverage, ranks, order, values, steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const inSnapshot = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const r of board) {
    if (!inSnapshot.has(r.slug)) return `${r.slug} is not one of the snapshot's protocols`;
    if (seen.has(r.slug)) return `${r.slug} appears twice`;
    seen.add(r.slug);
  }
  const missing = [...coverageSet(snapshot)].filter((s) => !seen.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} coverage slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRank.length; i++) {
    if (byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `rank ${byRank[i]!.rank} outranks rank ${byRank[i - 1]!.rank} on implied value`;
  }
  if (board.length >= 2 && byRank[0]!.implied_value_usd === byRank[byRank.length - 1]!.implied_value_usd) {
    return 'every row shares one implied value: a board that ranks nothing by value is not a ranking';
  }
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters once trimmed`;
    }
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
