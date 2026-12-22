// BotArena bot interface.
//
// A bot is a plain JavaScript function:
//
//     function decideBid(visibleState) -> integer bid | null (pass)
//
// The engine calls it once per order, for each bot separately, with only
// the state that bot may see: the current order (size and price ceiling),
// its own remaining capacity and score, how many orders are left in this
// leg, the public history of already-revealed orders, and a seeded
// random() stream. A bid is valid only when it is an integer above the
// bot's cost (3 points per capacity unit), not above the ceiling, and
// the bot still has enough capacity for the order. Anything else —
// null, a non-integer, a bid at or below cost, above the ceiling, or
// beyond remaining capacity — is recorded as a pass or an invalid bid
// and cannot win the order.
//
// visibleState = {
//   seat: 'A' | 'B',            // seat this leg; seat A wins ties
//   leg: 1 | 2,                 // the sequence is played twice, seats swapped
//   orderIndex: 0..29,          // position inside this leg
//   ordersLeft: 30..1,          // including the current order
//   order: { size, ceiling },   // size 1-5 units, ceiling 8-28 points
//   cost: number,               // 3 * size, what fulfilling costs you
//   capacityLeft: number,       // your units left this leg (starts at 24)
//   score: number,              // your points so far this leg
//   history: [...],             // revealed orders of this leg so far
//   random: () -> [0, 1),       // seeded stream: same seed, same numbers
// }

export const COST_PER_CAPACITY_UNIT = 3;
export const ORDERS_PER_LEG = 30;
export const STARTING_CAPACITY = 24;
export const TIE_PRIORITY_SEAT = 'A';

export function createVisibleStateForBot(fields) {
  return {
    seat: fields.seat,
    leg: fields.leg,
    orderIndex: fields.orderIndex,
    ordersLeft: ORDERS_PER_LEG - fields.orderIndex,
    order: { size: fields.order.size, ceiling: fields.order.ceiling },
    cost: COST_PER_CAPACITY_UNIT * fields.order.size,
    capacityLeft: fields.capacityLeft,
    score: fields.score,
    history: fields.history,
    random: fields.random,
  };
}

// Classify one submitted bid. Returns { valid, passed, problem } where
// problem is a short human-readable reason when the bid cannot win.
export function validateBotBid(bid, visibleState) {
  if (bid === null || bid === undefined) {
    return { valid: false, passed: true, problem: 'passed' };
  }
  if (!Number.isInteger(bid)) {
    return { valid: false, passed: false, problem: 'bid is not an integer' };
  }
  if (bid <= visibleState.cost) {
    return { valid: false, passed: false, problem: `bid ${bid} is not above cost ${visibleState.cost}` };
  }
  if (bid > visibleState.order.ceiling) {
    return { valid: false, passed: false, problem: `bid ${bid} is above ceiling ${visibleState.order.ceiling}` };
  }
  if (visibleState.order.size > visibleState.capacityLeft) {
    return { valid: false, passed: false, problem: `needs ${visibleState.order.size} capacity, only ${visibleState.capacityLeft} left` };
  }
  return { valid: true, passed: false, problem: null };
}

export const BOT_INTERFACE_EXAMPLE = `// A BotArena bot: receive the visible state, return a bid or pass.
export function decideBid(visibleState) {
  const { order, cost, capacityLeft, ordersLeft } = visibleState;
  if (order.size > capacityLeft) return null;      // cannot fulfil: pass
  const margin = order.ceiling - cost;
  if (margin < 2) return null;                     // not worth the capacity
  // Bid halfway between cost and ceiling, cheaper when capacity is plentiful.
  const plentiful = capacityLeft > ordersLeft;
  const bid = cost + Math.max(1, Math.round(margin * (plentiful ? 0.3 : 0.6)));
  return Math.min(bid, order.ceiling);             // integer, above cost
}`;
