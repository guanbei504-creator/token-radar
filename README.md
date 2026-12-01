# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/guanbei504-creator/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/guanbei504-creator/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A make.fun token-radar-01 entry. `main.ts` reads the sealed DefiLlama snapshot and ranks every
protocol that records no token yet by an implied token value, with a farm plan for each row.

**The model in one line:** implied value = a fitted launch value × a fitted launch odds. The
launch value is a regression of ln(market cap) on ln(TVL) fitted on the snapshot's priced peers;
the odds are a logistic fit on the launch record of every protocol listed at least a year. A
candidate term joins either fit only if it improves two held-out tests (leave-one-out and
walk-forward) and keeps its coefficient's sign in at least 90 per cent of bootstrap refits — on
this snapshot the value ladder kept 1 of 6 terms and the odds ladder 3 of 10, and the rejected
terms, a slug-length control among them, are published on the dashboard with their scores. The
odds fit's kept coefficients are published with standard errors from the fit's own information
matrix — years listed 1.795 ± 0.276, category launch share 6.757 ± 0.965, both pinned several
standard errors from zero, and the category's median age −0.673 ± 0.530, weaker at z 1.3 and kept
on its held-out record rather than its z. The odds fit's calibration is charted on the
dashboard from out-of-fold predictions, bottom bin included where it under-calls. The value
fit's category term was chased hard and rejected in public: twenty ways of adding a category
effect — median and mean residual offsets at six shrinkage strengths, a ratio-space multiple
at three, ridge dummies at six penalty strengths, empirical-Bayes shrinkage, 5-peer and
8-peer floors, and a size-curvature probe — all
fail the same gates, because the snapshot's 34 categories hold a median of 2 priced peers each;
the sweep is tabled on the dashboard with its scores. A Huber-robust refit of the size line
was tried as well and fails the same way (leave-one-out ×3.51 against ×3.40). Every
row also carries a costed verdict: at a standard $5,000 ticket, the depositor's slice of the
implied value less the farm plan's fees less the Treasury-bill interest forgone, per hands-on
hour, decides FARM, THIN or SKIP. Every input is a figure in the snapshot; no protocol name is
special-cased.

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
  live re-priced verdicts, a detail view per protocol with the figure's waterfall chart, the
  odds taken apart term by term with their standard errors, the category's own record and its
  nearest priced peers, the evidence section — both ladders, the category-effect sweep, the
  coefficients, the launch record, the odds calibration chart, and the value fit drawn as a
  scatter of every priced peer against its fitted line — and the already-trading view. The
  page's own verdict arithmetic mirrors the board's pricing term for term, and its integrity
  strip re-derives the priced peers' fitted values as well as every board row, and re-checks
  the calibration bins' arithmetic.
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
