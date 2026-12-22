// BotArena sealed-bid duel engine.
//
// Rules, exactly as briefed: a duel is 30 delivery orders (size 1-5
// capacity units, price ceiling 8-28 points). Each bot starts each leg
// with 24 capacity units. On every order both bots submit one hidden
// integer bid or pass. A bid is valid only above cost (3 points per
// capacity unit), at or below the ceiling, with enough capacity left.
// The lowest valid bid wins; equal bids go to seat A (fixed priority,
// shown in the app). The winner spends the capacity and earns its bid
// minus its cost. No valid bid: the order goes to nobody. The same
// order sequence is then played again with the seats swapped and
// capacity reset to 24; the higher total over both legs wins the duel,
// equal totals are a draw.
//
// Everything is deterministic: orders and each bot's random() stream
// derive from the seed alone, so seed + two bots = one exact duel log,
// identified by a short hash.

import {
  COST_PER_CAPACITY_UNIT,
  ORDERS_PER_LEG,
  STARTING_CAPACITY,
  createVisibleStateForBot,
  validateBotBid,
} from './bot-interface.js';
import { BUILTIN_BOTS, findBuiltinBot } from './builtin-bots.js';

export const DUEL_LOG_FORMAT = 'botarena-duel-log/v1';

// --- deterministic seeded randomness -------------------------------------

function hashSeedText(text) {
  // xmur3-style string hash -> 32-bit seed for mulberry32.
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^= h >>> 16) >>> 0;
}

export function createSeededRandom(seedText) {
  let a = hashSeedText(String(seedText));
  return function nextRandom() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateOrderSequence(seed) {
  const random = createSeededRandom(`orders:${seed}`);
  const orders = [];
  for (let i = 0; i < ORDERS_PER_LEG; i++) {
    orders.push({
      size: 1 + Math.floor(random() * 5), // 1..5 capacity units
      ceiling: 8 + Math.floor(random() * 21), // 8..28 points
    });
  }
  return orders;
}

// Short stable hash of a duel log (two FNV-1a passes, 16 hex chars).
export function hashDuelLog(log) {
  const text = JSON.stringify(log);
  const pass = (offset) => {
    let h = offset >>> 0;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  };
  return pass(2166136261) + pass(4242424242);
}

// --- one leg: 30 orders, fixed seats --------------------------------------

function explainOrderOutcome(entry, nameSeatA, nameSeatB) {
  const a = entry.seatA;
  const b = entry.seatB;
  if (!a.valid && !b.valid) {
    return `No valid bid (${nameSeatA} ${a.problem}; ${nameSeatB} ${b.problem}) — order unfilled, nobody scores.`;
  }
  if (a.valid && !b.valid) {
    return `${nameSeatA} wins as the only valid bid (${a.bid}); ${nameSeatB} ${b.problem}.`;
  }
  if (b.valid && !a.valid) {
    return `${nameSeatB} wins as the only valid bid (${b.bid}); ${nameSeatA} ${a.problem}.`;
  }
  if (a.bid === b.bid) {
    return `Tie at ${a.bid} — fixed seat priority gives the order to seat A (${nameSeatA}).`;
  }
  const winner = a.bid < b.bid ? nameSeatA : nameSeatB;
  const low = Math.min(a.bid, b.bid);
  const high = Math.max(a.bid, b.bid);
  return `${winner} wins with the lower valid bid, ${low} against ${high}.`;
}

export function runSealedBidLeg(orders, botSeatA, botSeatB, seed, legNumber) {
  const seats = [
    { seat: 'A', bot: botSeatA, capacityLeft: STARTING_CAPACITY, score: 0 },
    { seat: 'B', bot: botSeatB, capacityLeft: STARTING_CAPACITY, score: 0 },
  ];
  for (const side of seats) {
    side.random = createSeededRandom(`bot:${seed}:leg${legNumber}:${side.bot.id}`);
  }
  const entries = [];
  for (let i = 0; i < orders.length; i++) {
    const order = orders[i];
    const cost = COST_PER_CAPACITY_UNIT * order.size;
    const submissions = seats.map((side) => {
      const visibleState = createVisibleStateForBot({
        seat: side.seat,
        leg: legNumber,
        orderIndex: i,
        order,
        capacityLeft: side.capacityLeft,
        score: side.score,
        history: entries,
        random: side.random,
      });
      let bid = null;
      try {
        bid = side.bot.decideBid(visibleState);
      } catch {
        bid = null; // a throwing bot passes; the duel stays replayable
      }
      const verdict = validateBotBid(bid, visibleState);
      return {
        seat: side.seat,
        botId: side.bot.id,
        bid: Number.isInteger(bid) ? bid : null,
        valid: verdict.valid,
        passed: verdict.passed,
        problem: verdict.problem,
      };
    });
    const [subA, subB] = submissions;
    let winnerSeat = null;
    if (subA.valid && subB.valid) winnerSeat = subA.bid <= subB.bid ? 'A' : 'B'; // tie -> seat A
    else if (subA.valid) winnerSeat = 'A';
    else if (subB.valid) winnerSeat = 'B';

    let points = 0;
    if (winnerSeat) {
      const winner = seats[winnerSeat === 'A' ? 0 : 1];
      const winningBid = winnerSeat === 'A' ? subA.bid : subB.bid;
      points = winningBid - cost;
      winner.capacityLeft -= order.size;
      winner.score += points;
    }
    const entry = {
      orderIndex: i,
      size: order.size,
      ceiling: order.ceiling,
      cost,
      seatA: subA,
      seatB: subB,
      winnerSeat,
      winnerBotId: winnerSeat ? seats[winnerSeat === 'A' ? 0 : 1].bot.id : null,
      points,
      capacityAfter: { A: seats[0].capacityLeft, B: seats[1].capacityLeft },
      scoreAfter: { A: seats[0].score, B: seats[1].score },
      reason: '',
    };
    entry.reason = explainOrderOutcome(entry, botSeatA.name, botSeatB.name);
    entries.push(entry);
  }
  return {
    leg: legNumber,
    seatA: botSeatA.id,
    seatB: botSeatB.id,
    entries,
    scoreSeatA: seats[0].score,
    scoreSeatB: seats[1].score,
    capacityLeftSeatA: seats[0].capacityLeft,
    capacityLeftSeatB: seats[1].capacityLeft,
  };
}

// --- a full duel: same sequence twice, seats swapped -----------------------

export function runDuel(botAId, botBId, seed) {
  const botA = findBuiltinBot(botAId);
  const botB = findBuiltinBot(botBId);
  const orders = generateOrderSequence(seed);
  const leg1 = runSealedBidLeg(orders, botA, botB, seed, 1);
  const leg2 = runSealedBidLeg(orders, botB, botA, seed, 2); // seats swapped, capacity reset
  const totalA = leg1.scoreSeatA + leg2.scoreSeatB;
  const totalB = leg1.scoreSeatB + leg2.scoreSeatA;
  const log = {
    format: DUEL_LOG_FORMAT,
    seed: String(seed),
    botA: botA.id,
    botB: botB.id,
    tiePrioritySeat: 'A',
    orders,
    legs: [leg1, leg2],
    totals: { [botA.id]: totalA, [botB.id]: totalB },
    totalBotA: totalA,
    totalBotB: totalB,
    winnerBotId: totalA === totalB ? null : totalA > totalB ? botA.id : botB.id,
    draw: totalA === totalB,
  };
  log.hash = hashDuelLog({ ...log });
  return log;
}

// Flatten both legs into one 60-step timeline for arena and replay.
export function duelTimeline(log) {
  const steps = [];
  for (const leg of log.legs) {
    for (const entry of leg.entries) steps.push({ leg: leg.leg, seatA: leg.seatA, seatB: leg.seatB, ...entry });
  }
  return steps;
}

// --- leaderboard: round-robin, both seat orders -----------------------------

export function runRoundRobinLeaderboard(seedBase) {
  const table = new Map(
    BUILTIN_BOTS.map((bot) => [bot.id, { botId: bot.id, name: bot.name, played: 0, wins: 0, draws: 0, losses: 0, points: 0, scoreSum: 0 }]),
  );
  const duels = [];
  for (let i = 0; i < BUILTIN_BOTS.length; i++) {
    for (let j = i + 1; j < BUILTIN_BOTS.length; j++) {
      const first = BUILTIN_BOTS[i];
      const second = BUILTIN_BOTS[j];
      // Each pair meets in both seat orders, on its own derived seed.
      for (const [home, away] of [[first, second], [second, first]]) {
        const seed = `${seedBase}:${home.id}-vs-${away.id}`;
        const log = runDuel(home.id, away.id, seed);
        duels.push(log);
        const homeRow = table.get(home.id);
        const awayRow = table.get(away.id);
        homeRow.played++;
        awayRow.played++;
        homeRow.scoreSum += log.totals[home.id];
        awayRow.scoreSum += log.totals[away.id];
        if (log.draw) {
          homeRow.draws++;
          awayRow.draws++;
          homeRow.points += 1;
          awayRow.points += 1;
        } else if (log.winnerBotId === home.id) {
          homeRow.wins++;
          awayRow.losses++;
          homeRow.points += 3;
        } else {
          awayRow.wins++;
          homeRow.losses++;
          awayRow.points += 3;
        }
      }
    }
  }
  const rows = [...table.values()]
    .map((row) => ({ ...row, averageScore: row.played ? row.scoreSum / row.played : 0 }))
    .sort((x, y) => y.points - x.points || y.averageScore - x.averageScore || x.name.localeCompare(y.name));
  return { seedBase: String(seedBase), rows, duels };
}

// --- version comparison: X vs Y against the same opponents ------------------

export function compareBotVersions(versionXId, versionYId, opponentIds, seeds) {
  const matchups = [];
  const changedOrders = [];
  let totalX = 0;
  let totalY = 0;
  let winsX = 0;
  let winsY = 0;
  let drawsX = 0;
  let drawsY = 0;
  for (const opponentId of opponentIds) {
    for (const seed of seeds) {
      const logX = runDuel(versionXId, opponentId, seed);
      const logY = runDuel(versionYId, opponentId, seed);
      const scoreX = logX.totals[versionXId];
      const scoreY = logY.totals[versionYId];
      totalX += scoreX;
      totalY += scoreY;
      if (logX.winnerBotId === versionXId) winsX++;
      else if (logX.draw) drawsX++;
      if (logY.winnerBotId === versionYId) winsY++;
      else if (logY.draw) drawsY++;
      matchups.push({
        opponentId,
        seed: String(seed),
        scoreX,
        scoreY,
        opponentScoreVsX: logX.totals[opponentId],
        opponentScoreVsY: logY.totals[opponentId],
        hashX: logX.hash,
        hashY: logY.hash,
      });
      const stepsX = duelTimeline(logX);
      const stepsY = duelTimeline(logY);
      for (let s = 0; s < stepsX.length; s++) {
        const before = stepsX[s];
        const after = stepsY[s];
        // Compare from the tested bot's side: did it win, and for how much?
        const wonBefore = before.winnerBotId === versionXId;
        const wonAfter = after.winnerBotId === versionYId;
        const pointsBefore = wonBefore ? before.points : 0;
        const pointsAfter = wonAfter ? after.points : 0;
        if (wonBefore !== wonAfter || pointsBefore !== pointsAfter) {
          changedOrders.push({
            opponentId,
            seed: String(seed),
            leg: before.leg,
            orderIndex: before.orderIndex,
            size: before.size,
            ceiling: before.ceiling,
            before: wonBefore ? `won +${pointsBefore}` : before.winnerBotId ? 'lost' : 'unfilled',
            after: wonAfter ? `won +${pointsAfter}` : after.winnerBotId ? 'lost' : 'unfilled',
          });
        }
      }
    }
  }
  return {
    versionXId,
    versionYId,
    opponentIds,
    seeds: seeds.map(String),
    matchups,
    changedOrders,
    totalX,
    totalY,
    difference: totalY - totalX,
    winsX,
    winsY,
    drawsX,
    drawsY,
  };
}
