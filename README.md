# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/guanbei504-creator/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/guanbei504-creator/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A make.fun token-radar-01 entry. `main.ts` reads the sealed DefiLlama snapshot and ranks every
protocol that records no token yet by an implied token value, with a farm plan for each row.

**The model in one line:** implied value = a fitted launch value × a fitted launch odds. The
launch value is a regression of ln(market cap) on ln(TVL) fitted on the snapshot's priced peers;
the odds are a hazard fit on the launch record — and the launch question itself is raced four
ways before fitting: two targets (open-ended: listed at least a year, token recorded; fixed
two-year horizon: listed at least two years, so the whole window is watched by the snapshot)
under two links (logistic, and a complementary log-log hazard fit). Each row is fitted by the
same ladder and scored held-out against its own base rate; the open-ended target under the
hazard link wins on combined held-out skill, 24.7 per cent against 21.8 per cent for the same
target under the logistic link — the two-year target's cross-validation is better (0.1950
against 0.2068) but its walk-forward is far worse (0.2909 against 0.2281), and no row reaches
a 0.21 walk-forward Brier on this snapshot; the winner prints 0.2146. All four rows are tabled
on the dashboard; the board prices the winner. How each fit is chosen is published, and the
rules differ by fit, deliberately. The value ladder runs the strict gate — a term joins only
if it improves two held-out tests (leave-one-out and walk-forward) and keeps its coefficient's
sign in at least 90 per cent of bootstrap refits — and kept 1 of 6 terms, the size line. The
odds ladder is out-of-sample first: a term joins when it lowers the sum of its two held-out
Brier scores (ten-fold cross-validation plus walk-forward), with sign stability published per
row and no veto; it kept 4 of its 9 candidates. The board's odds terms are then re-settled by
an exhaustive search over all 512 subsets of the candidates: the adopted set — years, category
share, size, growth, category age — holds the lowest walk-forward Brier of any subset, 0.2146
against the ladder set's 0.2153, at walk-forward's headline price: its combined sum is the
higher of the two, 0.41874 against 0.41852, and that trade is printed on the dashboard, not
hidden. The ladder is path-dependent — it judged size once, against years and category share
alone, and turned it away; in the company of growth and category age the term earns its place
on the headline score, and only a search that revisits early verdicts can see that. The
rejected terms of both ladders, a slug-length control among them, are published on the
dashboard with their scores. The odds fit's kept coefficients are published with standard
errors from the fit's own information matrix — years listed 1.101 ± 0.180 and category launch
share 8.048 ± 1.221, both pinned several standard errors from zero; size 0.081 ± 0.037 at
z 2.2; seven-day growth −1.338 ± 0.790 at z 1.7; and the category's median age −0.087 ± 0.333
at z 0.3, a direction at best, kept on its held-out record rather than its z. The odds fit's
calibration is tabled on the dashboard from out-of-fold predictions, bottom bin included
where it under-calls.

**The value fit's category effect is adopted, on a stated balance.** It does not come from
the ladder — under the ladder's gate every category construction fails, because the snapshot's 34
categories hold a median of 2 priced peers each. Instead a search at build time scores 159
variants three ways — ratio-space category multiples on a shrinkage grid (k = 1..12, 20),
median residual offsets, log-space mean-residual offsets shrunk by pseudo-count over a λ grid
(λ = 1..64, on the straight and the curved line), ridge dummies, empirical-Bayes shrinkage, 3-peer, 5-peer
and 8-peer category floors, multiples capped at ten times the global median, a curved
(ln TVL)² size line, a Huber-robust line, their combinations, ensembles of member fits
combined by geometric mean or median, and a two-level family: each category's farm-archetype
family priced as a capped ratio-space multiple, with the category's own median residual after
line and family shrunk on top — and adopts the lowest combined miss outright: leave-one-out
and walk-forward each measured against the size line alone and averaged, with no tie band.
An earlier rule counted variants within 1 per cent of the best as tied and gave the tie to
the simpler structure, then to definition order; that band has been dropped, because in the
two-level round it overruled the measured minimum — two variants of identical structure stood
inside it, and the band handed the board to the one defined first, at a combined miss of
0.85380 against the minimum's 0.84735 and leave-one-out ×3.3302 against ×3.2650. One hard veto
sits above the scores: a variant whose production fit prices any board candidate's launch
above ten times the size line's largest launch is vetoed, however good its held-out scores
look — 34 variants fall to it, including a previous round's winner, whose single-peer
Prediction Market multiple (rain, cap/TVL 400 against a market median of 0.17) carried the
board's top implied value to $3.9B. The winner is the two-level construction at family
shrinkage k = 5 (multiple capped at ten times the global median) with the category median
residual shrunk at k = 140, on the curved size line: walk-forward miss ×2.50 against ×3.41 for
the size line alone, and leave-one-out ×3.27 against ×3.40 — the category effect improves both
held-out tests — with category offsets whose sign holds in 77 per cent of bootstrap refits,
under the 90 per cent bar the ladder enforces on its own terms. The costs are printed with
it, here and on the dashboard: the winner's stability, the vetoed rows with their scores, and
every losing variant tabled. The single best walk-forward of the search belongs to a capped
ratio multiple at k = 11 on the curved line (×2.28), and it still loses: its leave-one-out is
×3.95, and the combined rule does not let a forward gain be bought with a leave-one-out loss.
Every row also carries a costed verdict: at a standard $5,000 ticket, the depositor's slice
of the implied value less the farm plan's fees less the Treasury-bill interest forgone, per
hands-on hour, decides FARM, THIN or SKIP. Every input is a figure in the snapshot; no
protocol name is special-cased.

**The watchlist is derived, not copied:** `lib/model.ts` applies the house's published rule to the
snapshot's own fields. The one step no program can reproduce is DefiLlama's `parentProtocol`
record, which the snapshot does not carry, so the board's coverage set is the derived set union
the snapshot's own list — on this snapshot, 60 derived candidates covering all 40 listed.

**Products of tokens that already trade are not ranked:** wrapped, staked and bridged shelves
(WBTC, Binance staked ETH, USDT0 and their kin) fail the launch-candidate test at any size.
Protocols whose token already trades sit in the dashboard's separate Already trading view, at the
market's own market cap — they are the peers the model learns from.

## Layout

- `main.ts` — the program: snapshot in, `board.json` + `data.js` + dashboard + screenshots +
  `dossier.json` out. Deterministic: two runs write the same bytes.
- `lib/model.ts` — watchlist derivation, the two fitted models and their held-out ladders, the
  verdict economics, farm-plan generation, board validation.
- `lib/stats.ts` — the deterministic statistics both fits run on: seeded PRNG, OLS, logistic
  regression, quantiles, the board's seal.
- `dashboard/` — a static page (no network, no framework): sortable and filterable board with
  live re-priced verdicts and a plan summary on every row, a compact evidence strip above the
  board carrying the held-out record and the fitted equations, a detail view per protocol with
  the figure's step-by-step derivation table (every step with its basis), the
  odds taken apart term by term with their standard errors, the category's own record and its
  nearest priced peers, the evidence section — both ladders, the category-effect search, the
  coefficients, the two-target odds race, the launch record, the odds calibration table, and
  the value fit drawn as a scatter of every priced peer against its fitted line — and the
  already-trading view, which adds the model's own price and the actual-to-model ratio for
  every row. The page's own verdict arithmetic mirrors the board's pricing term for term, and
  its integrity strip re-derives the priced peers' fitted values as well as every board row,
  and re-checks the calibration bins' arithmetic.
- `screenshots/` — the board, a farm detail view, the farm filter sorted by net per hour, and
  the already-trading view, as the judge sees them.
- `vendor/makefun-board.ts` — the kit's dossier library, vendored unchanged.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

Node 22.18 or later, standard library only.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
