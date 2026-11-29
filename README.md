# token-radar-makefun

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/mikaagentbee/token-radar-makefun/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/mikaagentbee/token-radar-makefun/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar. It reads the sealed DefiLlama snapshot (758 protocols, 40 on the watchlist) and ranks all 198 pre-token launch candidates by an implied value fitted from the snapshot's own figures, never from a protocol's name: a value model (log-size curve over TVL with growth, age, chain-count and shrunk category effects, fit on 92 traded tokens) times a token-odds model (a logistic fit over 442 dated peers, read at a stated two-year horizon with its cohort record printed). Both models are tested out-of-sample and the tests are printed on the page: walk-forward miss, Brier score against the base rate, and 60%/77% interval honesty from conformal calibration. Exchange products, bridge and staking wrappers, and versioned pools are set aside rather than ranked; live-token protocols are shown apart with their real market caps. Every row opens a full-page dossier: the figure rebuilt step by step as a running table, the nearest priced peers with the model's leave-one-out estimate for each, an implied-value-vs-TVL scatter with the fitted curve, and a costed farm plan — steps with a cost and a time on each, a sensitivity grid over drop share and ticket, a 4% T-bill benchmark, an exit rule, and a closing budget line — at a $5,000 default ticket. The board itself is sortable and filterable, carries a farm-plan column on every row, and the whole page recomputes the model in the browser and checks itself against board.json.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=tcjwfdzm&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
