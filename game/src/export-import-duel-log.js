// Export and import of a full BotArena duel log as JSON.
//
// The exported document is the complete deterministic record of a duel:
// seed, both bots, the 30 orders, both legs with every bid, validity,
// winner, capacity and score after each order, the totals, and the
// short log hash. Importing it back re-checks the structure and the
// hash, so a tampered or truncated log is rejected instead of replayed.

import { DUEL_LOG_FORMAT, hashDuelLog } from './duel-engine.js';

export function exportDuelLogAsJson(log) {
  return JSON.stringify(log, null, 2);
}

export function downloadDuelLogJson(log) {
  const blob = new Blob([exportDuelLogAsJson(log)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `botarena-duel-${log.seed}-${log.hash}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

// Parse and validate an imported duel log. Throws Error with a readable
// message when the text is not a complete, untampered BotArena log.
export function importDuelLogFromJson(text) {
  let log;
  try {
    log = JSON.parse(text);
  } catch {
    throw new Error('Import failed: the text is not valid JSON.');
  }
  if (!log || log.format !== DUEL_LOG_FORMAT) {
    throw new Error(`Import failed: expected format "${DUEL_LOG_FORMAT}".`);
  }
  if (!Array.isArray(log.orders) || log.orders.length !== 30) {
    throw new Error('Import failed: a duel log holds exactly 30 orders.');
  }
  if (!Array.isArray(log.legs) || log.legs.length !== 2) {
    throw new Error('Import failed: a duel log holds exactly 2 legs (seats swapped).');
  }
  for (const leg of log.legs) {
    if (!Array.isArray(leg.entries) || leg.entries.length !== 30) {
      throw new Error('Import failed: each leg holds exactly 30 order entries.');
    }
  }
  const { hash, ...unsigned } = log;
  if (hashDuelLog(unsigned) !== hash) {
    throw new Error('Import failed: log hash mismatch — the log was changed after export.');
  }
  return log;
}
