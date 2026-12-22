# BotArena — a replayable duel arena for autonomous bots

[![make.fun bounty](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/competitions/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/ASEP9929/makefun-botarena-02/rank.svg)](https://make.fun/competitions/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/ASEP9929/makefun-botarena-02/reward.svg)](https://make.fun/competitions/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

BotArena is a static browser app where autonomous bot strategies compete in
**sealed-bid delivery duels** that can be replayed exactly. Watch a duel live,
replay a loss order by order from its seed, run a round-robin league, and
compare two versions of your own bot against the same opponents on the same
seeds. Bounty: https://make.fun/competitions/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b

## Open the app

No build step, no network, no accounts. Serve the `game/` folder with any
static HTTP server and open it in desktop Chrome:

```sh
cd game
python3 -m http.server 8000
# then open http://localhost:8000/
```

(A static server is needed because Chrome does not load ES modules from a
`file://` page opened by double-click.)

Screens can be deep-linked with query parameters, for example
`?screen=replay&seed=42017&a=taktik-v2&b=sprint&step=17`,
`?screen=leaderboard&lbseed=league-7`, or
`?screen=compare&x=taktik-v1&y=taktik-v2&cseed=1101`.

## The duel rules

- A duel has exactly **30 delivery orders**. Each order needs **1–5 capacity
  units** and pays at most a **ceiling of 8–28 points**.
- Each bot starts each leg with **24 capacity units**.
- On every order both bots see the order size, the price ceiling and their
  own remaining capacity, and submit one hidden **integer bid**, or pass.
- A bid is valid only if it is **above the bot's cost** (3 points per
  capacity unit), **not above the ceiling**, and the bot has **enough
  capacity** left.
- The **lowest valid bid wins**; on equal bids the fixed seat priority
  decides — **seat A** wins ties (shown on every bot card).
- The winner spends the capacity and earns **its bid minus its cost**.
  If no bid is valid, the order goes to nobody.
- The same order sequence is played **twice with the seats swapped** and
  capacity reset to 24. The higher total over both legs wins; equal totals
  are a draw.

Everything is deterministic: orders and each bot's random stream derive from
the seed alone, so the same seed and the same two bots always produce exactly
the same duel log. The seed and a short hash of the log are shown on the
arena and replay screens.

## Screens

1. **Arena** — choose bot A, bot B and a seed; play, pause, step forward and
   back through all 60 orders (30 per leg), with both bids, the winner,
   capacity left and running score visible.
2. **Replay** — rebuild any finished duel from its seed (or an imported log)
   and step through every order, with the reason each order was won or lost
   and the seed + log hash in large type.
3. **Leaderboard** — round-robin of all built-in bots, each pair in both seat
   orders, with wins/draws/losses, league points (3 per win, 1 per draw) and
   average score.
4. **Version comparison** — run bot version X and version Y against the same
   three opponents on the same seeds; see the total difference and the list
   of orders whose outcome changed.
5. **Developer** — the bot interface with a worked example, plus JSON export
   and import of a full duel log (hash-verified on import).

Built-in deterministic bots: **Sprint** (volume on small orders), **Marge**
(margin first), **Taktik v1** (adapts to capacity vs orders left),
**Taktik v2** (rations capacity by margin per unit, asks the ceiling when
uncontested) and **Zufall-fix** (seeded pseudo-random).

## Bot interface

A bot is a JavaScript function that receives the visible state and returns an
integer bid, or `null` to pass:

```js
export function decideBid(visibleState) {
  const { order, cost, capacityLeft, ordersLeft } = visibleState;
  if (order.size > capacityLeft) return null;   // cannot fulfil: pass
  const margin = order.ceiling - cost;
  if (margin < 2) return null;                  // not worth the capacity
  const plentiful = capacityLeft > ordersLeft;
  const bid = cost + Math.max(1, Math.round(margin * (plentiful ? 0.3 : 0.6)));
  return Math.min(bid, order.ceiling);          // integer, above cost
}
```

`visibleState` holds: `seat` (`'A'`/`'B'`, seat A wins ties), `leg` (1 or 2),
`orderIndex` (0–29), `ordersLeft` (including the current order),
`order: { size, ceiling }`, `cost` (3 × size), your `capacityLeft` and
`score`, the public `history` of revealed orders this leg, and `random()` —
a seeded stream in `[0, 1)`. Never call `Math.random()` or read the clock:
determinism is what makes replays exact. Invalid bids (non-integer, at or
below cost, above the ceiling, beyond capacity) are recorded and cannot win.

## Add your own bot

1. Write a `decideBid(visibleState)` function in `game/src/builtin-bots.js`.
2. Add one entry to the `BUILTIN_BOTS` roster there:
   `{ id: 'my-bot', name: 'My Bot', style: 'One-line description.', decideBid: myBotDecideBid }`.
3. Reload — the bot appears in the arena, replay, leaderboard and version
   comparison automatically. Use the comparison screen to prove a new
   version beats the old one on identical tasks.

## Duel-log export / import

The Developer screen exports the full duel log as JSON
(`botarena-duel-log/v1`): seed, both bots, all 30 orders, both legs with
every bid, validity, winner, capacity and score after each order, the totals
and the log hash. Importing a log re-checks its structure and hash, then
opens it in Replay. The functions live in `game/src/export-import-duel-log.js`
(`exportDuelLogAsJson`, `importDuelLogFromJson`).

## Repository layout

- `game/` — the app as static files (`game/index.html` at its root, source in
  `game/src/`: duel engine, built-in bots, bot interface, log export/import,
  screens, stylesheet). No external fonts, scripts or network requests.
- `main.ts` — Node 22 entry program (standard library only): copies `game/`
  and `screenshots/` to `/output` (override with an argument or
  `$OUTPUT_DIR`) and writes `dossier.json` with `buildDossier` from
  `vendor/makefun-game.ts`, make.fun's game library, included unchanged.
- `screenshots/` — real captures of the running app (arena, replay,
  leaderboard, version comparison).
- `LICENSE` — MIT.

## License

MIT — see `LICENSE`. The vendored `vendor/makefun-game.ts` is make.fun's
dossier library, included unchanged as the kit requires.
