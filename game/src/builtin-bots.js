// Built-in deterministic reference bots for BotArena.
//
// Every bot is a decideBid(visibleState) function (see bot-interface.js).
// None of them uses Math.random or the clock: Zufall-fix draws only from
// the seeded visibleState.random() stream, so the same seed and the same
// two bots always produce exactly the same duel log.

function sprintDecideBid(state) {
  // Sprint: win volume. Bids just above cost on small orders it can
  // fulfil, banking many small margins; bulky orders are left alone so
  // capacity lasts deep into the leg.
  if (state.order.size > state.capacityLeft) return null;
  if (state.order.size >= 4) return null;
  const bid = state.cost + 2;
  return bid <= state.order.ceiling ? bid : null;
}

function margeDecideBid(state) {
  // Marge: margin first. Only bids when the ceiling leaves a fat margin,
  // and then asks close to the ceiling, accepting fewer wins.
  if (state.order.size > state.capacityLeft) return null;
  const margin = state.order.ceiling - state.cost;
  if (margin < 8) return null;
  return state.order.ceiling - 2;
}

function taktikV1DecideBid(state) {
  // Taktik v1: adapts to remaining capacity and orders left. Capacity is
  // plentiful when it exceeds the orders still to come, scarce when it
  // must be rationed; scarce capacity demands a bigger share of margin.
  if (state.order.size > state.capacityLeft) return null;
  const margin = state.order.ceiling - state.cost;
  if (margin < 1) return null;
  const ration = state.capacityLeft / Math.max(1, state.ordersLeft);
  const share = ration >= 1.2 ? 0.2 : ration >= 0.7 ? 0.45 : 0.75;
  const bid = state.cost + Math.max(1, Math.round(margin * share));
  return Math.min(bid, state.order.ceiling);
}

function taktikV2DecideBid(state) {
  // Taktik v2: like v1, but prices capacity per unit and reads the
  // public history. When the opponent no longer has capacity for this
  // order the bid is uncontested, so it asks the full ceiling. It skips
  // bulky orders whose margin per capacity unit is thin while capacity
  // is scarce, and spends freely in the endgame, when leftover capacity
  // would otherwise be wasted.
  if (state.order.size > state.capacityLeft) return null;
  const margin = state.order.ceiling - state.cost;
  if (margin < 1) return null;
  const last = state.history[state.history.length - 1];
  const opponentCapacity = last ? last.capacityAfter[state.seat === 'A' ? 'B' : 'A'] : 24;
  if (opponentCapacity < state.order.size) return state.order.ceiling;
  const marginPerUnit = margin / state.order.size;
  const ration = state.capacityLeft / Math.max(1, state.ordersLeft);
  const endgame = state.ordersLeft <= 4;
  // Ration capacity: while it is scarce, only orders paying a healthy
  // margin per capacity unit are worth contesting at all.
  if (!endgame && marginPerUnit < (ration >= 1 ? 1.2 : 2.4)) return null;
  const share = endgame ? 0.25 : 0.6;
  const bid = state.cost + Math.max(1, Math.round(margin * share));
  return Math.min(bid, state.order.ceiling);
}

function zufallFixDecideBid(state) {
  // Zufall-fix: seeded pseudo-random. Passes about one order in six,
  // otherwise bids a uniformly drawn valid integer. Deterministic
  // because the engine seeds state.random() from the duel seed.
  if (state.order.size > state.capacityLeft) return null;
  const margin = state.order.ceiling - state.cost;
  if (margin < 1) return null;
  if (state.random() < 0.16) return null;
  return state.cost + 1 + Math.floor(state.random() * margin);
}

export const BUILTIN_BOTS = [
  {
    id: 'sprint',
    name: 'Sprint',
    style: 'Volume: bids just above cost on small orders, banking many small margins.',
    decideBid: sprintDecideBid,
  },
  {
    id: 'marge',
    name: 'Marge',
    style: 'Margin: only bids on fat ceilings, asking near the ceiling.',
    decideBid: margeDecideBid,
  },
  {
    id: 'taktik-v1',
    name: 'Taktik v1',
    style: 'Adaptive: share of margin depends on capacity vs orders left.',
    decideBid: taktikV1DecideBid,
  },
  {
    id: 'taktik-v2',
    name: 'Taktik v2',
    style: 'Adaptive v2: rations capacity by margin per unit, asks ceiling when uncontested.',
    decideBid: taktikV2DecideBid,
  },
  {
    id: 'zufall-fix',
    name: 'Zufall-fix',
    style: 'Seeded pseudo-random valid bids, occasional passes.',
    decideBid: zufallFixDecideBid,
  },
];

export function findBuiltinBot(botId) {
  return BUILTIN_BOTS.find((bot) => bot.id === botId) || BUILTIN_BOTS[0];
}
