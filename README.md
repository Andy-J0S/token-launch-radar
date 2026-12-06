# Token Launch Radar

[![make.fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Andy-J0S/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Andy-J0S/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

A token launch radar for the [make.fun](https://make.fun/bounty/token-radar-01) bounty
**token-radar-01**: it reads a sealed DefiLlama snapshot of 758 protocols, works out
which ones still record no token and are not a wrapped or staked product of one that
trades, and ranks them by what their launch would be worth — then hands in a static
web dashboard with the board, a detail view for every protocol, and the steps to
farm it.

## What it does

- **Board — 227 rows.** The whole watchlist is covered (40/40 protocols with at
  least $50M TVL and no token recorded), plus 187 pre-token protocols below that
  floor. Every row carries an implied value, an expected value, and a 7-step farm
  plan with cost and time.
- **Model, fitted in every run.** `log10(traded value) = 3.1937 + 0.4982 × log10(TVL)`,
  fitted by least squares on 90 cleaned live-token comps (bridges, versioned
  listings, and extreme market-cap/TVL ratios removed). Implied value is the curve
  at the protocol's TVL, times a growth factor (7-day TVL rate, clamped to ±30% a
  week, run forward 2 weeks) and a seasoning factor (0.80 rising to 1.00 over
  3 years). Expected value is implied value times launch odds — the empirical
  share of similar protocols (same category and age bucket) that already record a
  token. No launch date is ever claimed; the snapshot has none.
- **Honest validation.** Out-of-sample median miss: 5-fold ×3.20, leave-one-out
  ×3.25, time-split (train before 2024, test 2024+) ×2.67. These numbers are shown
  on the dashboard, not hidden.
- **Farm economics, per row.** Farmer gross is expected value × 10% airdrop pool ×
  1/2000 share; net is gross minus capital minus gas. Verdicts: FARM at net ≥ $150,
  THIN at net ≥ $0, otherwise SKIP. Current board: FARM 64 / THIN 139 / SKIP 24.
- **Dashboard.** A static page (`dashboard/`) that renders with no network: board
  sorting, search/category/chain/watchlist-only filters, a detail view per protocol
  with the model breakdown, farm plan and sensitivity, and a separate live-token
  tab. Total dashboard source is 35,073 bytes.

## Top of the board

1. Sentora Curator — $70.5M implied
2. Steakhouse Financial — $69.3M implied
3. Gauntlet — $56.7M implied
4. Veda — $49.9M implied
5. USDD — $43.3M implied

Implied value is the model's estimate, not a price and not a promise.

## Run it

Node 22.18 or later, standard library only.

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

That writes `out/board.json`, `out/data.js`, copies `dashboard/` and
`screenshots/` into `out/`, and writes `out/dossier.json`. Run it twice from any
working directory: the output is byte-identical.

## Layout

- `main.ts` — entry point; uses its own directory as the repo root, never the
  working directory.
- `lib/model.ts` — the comps model, validation, farm plans, and economics.
- `vendor/makefun-board.ts` — the kit's dossier builder, unchanged.
- `dashboard/` — the static dashboard (`index.html`, `app.js`, `app.css`).
- `screenshots/` — the three screenshots: the board, a protocol detail view,
  and a filtered view (each 1280×800, under 512 KB).

## License

MIT — see `LICENSE`.
