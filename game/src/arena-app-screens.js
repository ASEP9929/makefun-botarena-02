// BotArena app: five screens driven by the real sealed-bid engine.
// Arena (live duel), Replay (step a finished duel from its seed),
// Leaderboard (round-robin), Version comparison (X vs Y, same opponents
// and seeds), Developer (bot interface + duel-log export/import).
// Screen state can be deep-linked with query parameters, e.g.
// ?screen=replay&seed=42017&a=taktik-v2&b=sprint&step=17

import { BUILTIN_BOTS, findBuiltinBot } from './builtin-bots.js';
import { BOT_INTERFACE_EXAMPLE } from './bot-interface.js';
import {
  compareBotVersions,
  duelTimeline,
  runDuel,
  runRoundRobinLeaderboard,
} from './duel-engine.js';
import {
  downloadDuelLogJson,
  exportDuelLogAsJson,
  importDuelLogFromJson,
} from './export-import-duel-log.js';

const params = new URLSearchParams(location.search);
const state = {
  screen: params.get('screen') || 'arena',
  botA: params.get('a') || 'taktik-v2',
  botB: params.get('b') || 'sprint',
  seed: params.get('seed') || '42017',
  arenaCursor: clampInt(params.get('step'), 0, 60, 0),
  replayIndex: clampInt(params.get('step'), 0, 59, 16),
  replayLog: null, // set when a log is imported on the developer screen
  leagueSeed: params.get('lbseed') || 'league-7',
  versionX: params.get('x') || 'taktik-v1',
  versionY: params.get('y') || 'taktik-v2',
  compareSeed: params.get('cseed') || '1101',
  playing: false,
  timer: null,
  devMessage: '',
  devMessageOk: true,
};

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function esc(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function botOptions(selectedId) {
  return BUILTIN_BOTS.map(
    (bot) => `<option value="${bot.id}"${bot.id === selectedId ? ' selected' : ''}>${esc(bot.name)}</option>`,
  ).join('');
}

// Per-identity view of one timeline step: bot A of the duel sits in
// seat A in leg 1 and seat B in leg 2 (seats swapped), and vice versa.
function identityView(step, log) {
  const aIsSeatA = step.leg === 1;
  const subA = aIsSeatA ? step.seatA : step.seatB;
  const subB = aIsSeatA ? step.seatB : step.seatA;
  return {
    subA,
    subB,
    seatOfA: aIsSeatA ? 'A' : 'B',
    seatOfB: aIsSeatA ? 'B' : 'A',
    capacityA: aIsSeatA ? step.capacityAfter.A : step.capacityAfter.B,
    capacityB: aIsSeatA ? step.capacityAfter.B : step.capacityAfter.A,
    winnerIdentity: step.winnerBotId === null ? null : step.winnerBotId === log.botA && log.botA !== log.botB
      ? 'A'
      : step.winnerBotId === log.botB && log.botA !== log.botB
        ? 'B'
        : (step.winnerSeat === (aIsSeatA ? 'A' : 'B') ? 'A' : 'B'),
  };
}

// Running totals per duel identity after each of the 60 steps.
function runningTotals(log) {
  const steps = duelTimeline(log);
  let totalA = 0;
  let totalB = 0;
  let winsA = 0;
  let winsB = 0;
  return steps.map((step) => {
    const view = identityView(step, log);
    if (view.winnerIdentity === 'A') { totalA += step.points; winsA++; }
    if (view.winnerIdentity === 'B') { totalB += step.points; winsB++; }
    return { ...step, view, totalA, totalB, winsA, winsB };
  });
}

function bidHtml(submission, revealed) {
  if (!revealed) return '<span class="bid-value pass">sealed</span>';
  if (submission.bid === null) return '<span class="bid-value pass">pass</span>';
  if (!submission.valid) return `<span class="bid-value invalid">${submission.bid} ✗</span>`;
  return `<span class="bid-value">${submission.bid}</span>`;
}

function botCardHtml({ side, bot, seat, score, capacity, submission, revealed, wins, winnerNow }) {
  const priority = seat === 'A' ? ' priority' : '';
  const priorityNote = seat === 'A' ? ' · tie priority' : '';
  return `
  <article class="bot-card side-${side}${winnerNow ? ' winner-now' : ''}">
    <div class="bot-head">
      <div class="bot-name">${esc(bot.name)}</div>
      <div class="seat-badge${priority}">SEAT ${seat}${priorityNote}</div>
    </div>
    <p class="bot-style">${esc(bot.style)}</p>
    <div class="score-row">
      <div class="big-score">${score}</div>
      <div class="score-caption">points<br>both legs</div>
    </div>
    <div class="bid-box"><span class="bid-label">bid this order</span>${bidHtml(submission, revealed)}</div>
    <div class="capacity">
      <div class="capacity-head"><span>Capacity left (this leg)</span><strong>${capacity} / 24</strong></div>
      <div class="capacity-bar"><div class="capacity-fill" style="width:${(capacity / 24) * 100}%"></div></div>
    </div>
    <div class="wins-line">Orders won so far: <strong>${wins}</strong></div>
  </article>`;
}

function timelineHtml(steps, currentIndex, clickable, revealedUpTo = 60) {
  const cells = steps.map((step, i) => {
    const cls = i >= revealedUpTo
      ? 'unrevealed'
      : step.view.winnerIdentity === 'A' ? 'won-a' : step.view.winnerIdentity === 'B' ? 'won-b' : 'unfilled';
    const current = i === currentIndex ? ' current' : '';
    const legBreak = i === 30 ? ' leg-break' : '';
    const title = `Leg ${step.leg} order ${step.orderIndex + 1}: ${step.reason}`;
    return clickable
      ? `<button type="button" class="cell ${cls}${current}${legBreak}" data-replay-step="${i}" title="${esc(title)}" aria-label="${esc(title)}"></button>`
      : `<div class="cell ${cls}${current}${legBreak}" title="${esc(title)}"></div>`;
  }).join('');
  return `<div class="timeline">${cells}</div>`;
}

function seedHashHtml(log, big, note) {
  return `
  <div class="seed-hash${big ? ' big' : ''}">
    <span><span class="label">Seed</span><br><span class="value">${esc(log.seed)}</span></span>
    <span><span class="label">Duel-log hash</span><br><span class="value hash">#${esc(log.hash)}</span></span>
    <span class="note">${esc(note)}</span>
  </div>`;
}

function duelControlsHtml(prefix) {
  return `
  <div class="controls">
    <div class="field"><label for="${prefix}-a">Bot A</label><select id="${prefix}-a">${botOptions(state.botA)}</select></div>
    <div class="field"><label for="${prefix}-b">Bot B</label><select id="${prefix}-b">${botOptions(state.botB)}</select></div>
    <div class="field"><label for="${prefix}-seed">Seed</label><input class="seed" id="${prefix}-seed" value="${esc(state.seed)}"></div>
    <button type="button" class="btn primary" id="${prefix}-load">${prefix === 'arena' ? 'New duel' : 'Load replay'}</button>
  </div>`;
}

function readDuelControls(prefix) {
  state.botA = document.getElementById(`${prefix}-a`).value;
  state.botB = document.getElementById(`${prefix}-b`).value;
  state.seed = document.getElementById(`${prefix}-seed`).value.trim() || '42017';
  state.replayLog = null;
}

// --- Screen 1: Arena / live duel -------------------------------------------

function renderArena(root) {
  const log = runDuel(state.botA, state.botB, state.seed);
  const steps = runningTotals(log);
  const cursor = Math.min(state.arenaCursor, 60);
  const shown = cursor > 0 ? steps[cursor - 1] : null;
  const upcoming = cursor < 60 ? steps[cursor] : null;
  const focus = shown || upcoming;
  const botA = findBuiltinBot(log.botA);
  const botB = findBuiltinBot(log.botB);
  const scoreA = shown ? shown.totalA : 0;
  const scoreB = shown ? shown.totalB : 0;
  const capA = shown ? shown.view.capacityA : 24;
  const capB = shown ? shown.view.capacityB : 24;
  const verdict = !shown
    ? 'Bids are sealed. Press play or step to reveal order 1.'
    : shown.view.winnerIdentity === null
      ? 'No valid bid — order unfilled, nobody scores.'
      : `${esc(findBuiltinBot(shown.winnerBotId).name)} takes it <span class="pts">+${shown.points} pts</span> (bid − cost).`;
  const finalBanner = cursor === 60
    ? `<div class="final-banner">${log.draw
        ? `Draw — ${log.totalBotA} : ${log.totalBotB} over both legs`
        : `${esc(findBuiltinBot(log.winnerBotId).name)} wins the duel ${Math.max(log.totalBotA, log.totalBotB)} : ${Math.min(log.totalBotA, log.totalBotB)}`}</div>`
    : '';

  root.innerHTML = `
    ${duelControlsHtml('arena')}
    ${seedHashHtml(log, false, 'Same seed + same bots always replay this exact duel.')}
    <div class="duel-board">
      ${botCardHtml({ side: 'a', bot: botA, seat: focus.view.seatOfA, score: scoreA, capacity: capA, submission: focus.view.subA, revealed: !!shown, wins: shown ? shown.winsA : 0, winnerNow: !!shown && shown.view.winnerIdentity === 'A' })}
      <section class="panel order-card">
        <div class="order-kicker">Leg ${focus.leg} of 2 · seats ${focus.leg === 1 ? 'as chosen' : 'swapped'}</div>
        <div class="order-title">Order ${focus.orderIndex + 1} / 30</div>
        <div class="order-stats">
          <div class="stat"><div class="num">${focus.size}</div><div class="cap">size units</div></div>
          <div class="stat"><div class="num">${focus.ceiling}</div><div class="cap">ceiling pts</div></div>
          <div class="stat"><div class="num">${focus.cost}</div><div class="cap">cost 3/unit</div></div>
        </div>
        <p class="verdict">${verdict}</p>
      </section>
      ${botCardHtml({ side: 'b', bot: botB, seat: focus.view.seatOfB, score: scoreB, capacity: capB, submission: focus.view.subB, revealed: !!shown, wins: shown ? shown.winsB : 0, winnerNow: !!shown && shown.view.winnerIdentity === 'B' })}
    </div>
    <div class="transport">
      <button type="button" class="btn" id="arena-restart">⏮ Restart</button>
      <button type="button" class="btn" id="arena-back" ${cursor === 0 ? 'disabled' : ''}>◀ Step back</button>
      <button type="button" class="btn primary" id="arena-play">${state.playing ? '⏸ Pause' : '▶ Play'}</button>
      <button type="button" class="btn" id="arena-forward" ${cursor === 60 ? 'disabled' : ''}>Step forward ▶</button>
      <span class="spacer"></span>
      <span class="progress-label">${cursor} / 60 orders revealed</span>
    </div>
    ${timelineHtml(steps, cursor - 1, false, cursor)}
    <div class="timeline-legend">
      <span><span class="swatch" style="background:var(--cyan)"></span>${esc(botA.name)} won</span>
      <span><span class="swatch" style="background:var(--coral)"></span>${esc(botB.name)} won</span>
      <span><span class="swatch" style="background:#475569"></span>unfilled (no valid bid)</span>
      <span>Leg 1 = first 30 cells · leg 2 = same orders, seats swapped, capacity reset to 24</span>
    </div>
    ${finalBanner}`;

  document.getElementById('arena-load').addEventListener('click', () => {
    readDuelControls('arena');
    state.arenaCursor = 0;
    stopPlaying();
    render();
  });
  document.getElementById('arena-restart').addEventListener('click', () => { state.arenaCursor = 0; stopPlaying(); render(); });
  document.getElementById('arena-back').addEventListener('click', () => { state.arenaCursor = Math.max(0, cursor - 1); stopPlaying(); render(); });
  document.getElementById('arena-forward').addEventListener('click', () => { state.arenaCursor = Math.min(60, cursor + 1); stopPlaying(); render(); });
  document.getElementById('arena-play').addEventListener('click', () => {
    if (state.playing) { stopPlaying(); render(); return; }
    if (state.arenaCursor >= 60) state.arenaCursor = 0;
    state.playing = true;
    state.timer = setInterval(() => {
      state.arenaCursor++;
      if (state.arenaCursor >= 60) stopPlaying();
      render();
    }, 750);
    render();
  });
}

function stopPlaying() {
  state.playing = false;
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
}

// --- Screen 2: Replay --------------------------------------------------------

function renderReplay(root) {
  const log = state.replayLog || runDuel(state.botA, state.botB, state.seed);
  const steps = runningTotals(log);
  const index = Math.min(state.replayIndex, 59);
  const step = steps[index];
  const botA = findBuiltinBot(log.botA);
  const botB = findBuiltinBot(log.botB);
  const validity = (sub) => sub.valid
    ? '<strong style="color:var(--green)">valid</strong>'
    : `<strong style="color:var(--coral)">${esc(sub.problem)}</strong>`;

  root.innerHTML = `
    ${duelControlsHtml('replay')}
    ${seedHashHtml(log, true, state.replayLog ? 'Imported log — hash verified on import.' : 'Rebuilt from the seed alone: identical log, identical hash.')}
    <div class="duel-board">
      ${botCardHtml({ side: 'a', bot: botA, seat: step.view.seatOfA, score: step.totalA, capacity: step.view.capacityA, submission: step.view.subA, revealed: true, wins: step.winsA, winnerNow: step.view.winnerIdentity === 'A' })}
      <section class="panel order-card">
        <div class="order-kicker">Leg ${step.leg} of 2 · replay</div>
        <div class="order-title">Order ${step.orderIndex + 1} / 30</div>
        <div class="order-stats">
          <div class="stat"><div class="num">${step.size}</div><div class="cap">size units</div></div>
          <div class="stat"><div class="num">${step.ceiling}</div><div class="cap">ceiling pts</div></div>
          <div class="stat"><div class="num">${step.cost}</div><div class="cap">cost 3/unit</div></div>
        </div>
        <p class="verdict">${esc(step.reason)}</p>
        <p style="color:var(--muted);margin:0">${esc(botA.name)} bid: ${validity(step.view.subA)} · ${esc(botB.name)} bid: ${validity(step.view.subB)}</p>
      </section>
      ${botCardHtml({ side: 'b', bot: botB, seat: step.view.seatOfB, score: step.totalB, capacity: step.view.capacityB, submission: step.view.subB, revealed: true, wins: step.winsB, winnerNow: step.view.winnerIdentity === 'B' })}
    </div>
    <div class="transport">
      <button type="button" class="btn" id="replay-prev" ${index === 0 ? 'disabled' : ''}>◀ Previous order</button>
      <input type="range" id="replay-slider" min="0" max="59" value="${index}" aria-label="Replay order">
      <button type="button" class="btn" id="replay-next" ${index === 59 ? 'disabled' : ''}>Next order ▶</button>
      <span class="progress-label">step ${index + 1} / 60</span>
    </div>
    ${timelineHtml(steps, index, true)}
    <div class="timeline-legend">
      <span>Click any cell to jump to that order.</span>
      <span>Final: <strong style="color:var(--text)">${esc(botA.name)} ${log.totalBotA} : ${log.totalBotB} ${esc(botB.name)}</strong>
      — ${log.draw ? 'draw' : `${esc(findBuiltinBot(log.winnerBotId).name)} wins`}</span>
    </div>`;

  document.getElementById('replay-load').addEventListener('click', () => {
    readDuelControls('replay');
    state.replayIndex = 0;
    render();
  });
  document.getElementById('replay-prev').addEventListener('click', () => { state.replayIndex = Math.max(0, index - 1); render(); });
  document.getElementById('replay-next').addEventListener('click', () => { state.replayIndex = Math.min(59, index + 1); render(); });
  document.getElementById('replay-slider').addEventListener('input', (event) => {
    state.replayIndex = Number(event.target.value);
    render();
  });
  root.querySelectorAll('[data-replay-step]').forEach((cell) => {
    cell.addEventListener('click', () => { state.replayIndex = Number(cell.dataset.replayStep); render(); });
  });
}

// --- Screen 3: Leaderboard ---------------------------------------------------

function renderLeaderboard(root) {
  const league = runRoundRobinLeaderboard(state.leagueSeed);
  const rows = league.rows.map((row, i) => `
    <tr class="${i === 0 ? 'leader' : ''}">
      <td class="rank">${i + 1}</td>
      <td class="bot-cell">${esc(row.name)}</td>
      <td class="num">${row.played}</td>
      <td class="num">${row.wins}</td>
      <td class="num">${row.draws}</td>
      <td class="num">${row.losses}</td>
      <td class="num points-cell">${row.points}</td>
      <td class="num">${row.averageScore.toFixed(1)}</td>
    </tr>`).join('');
  const fixtures = league.duels.map((log) => {
    const a = findBuiltinBot(log.botA);
    const b = findBuiltinBot(log.botB);
    const result = log.draw ? 'draw' : `${esc(findBuiltinBot(log.winnerBotId).name)} wins`;
    return `<tr><td>${esc(a.name)} vs ${esc(b.name)}</td><td class="num">${log.totalBotA} : ${log.totalBotB}</td><td>${result}</td><td style="color:var(--muted)">#${esc(log.hash)}</td></tr>`;
  }).join('');

  root.innerHTML = `
    <h2 class="screen-title">Leaderboard — round-robin league</h2>
    <p class="screen-sub">Every built-in bot meets every other bot in <strong>both seat orders</strong>
    (${league.duels.length} duels, each 30 orders played twice with seats swapped).
    League points: <strong>3</strong> per win, <strong>1</strong> per draw. Fully deterministic from the league seed.</p>
    <div class="controls">
      <div class="field"><label for="league-seed">League seed</label><input class="seed" id="league-seed" value="${esc(state.leagueSeed)}"></div>
      <button type="button" class="btn primary" id="league-run">Run league</button>
    </div>
    <section class="panel" style="margin-top:14px">
      <table class="data">
        <thead><tr><th>#</th><th>Bot</th><th class="num">Played</th><th class="num">Wins</th><th class="num">Draws</th><th class="num">Losses</th><th class="num">Points</th><th class="num">Avg score</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </section>
    <section class="panel" style="margin-top:14px">
      <table class="data">
        <thead><tr><th>Fixture (both seat orders)</th><th class="num">Total</th><th>Result</th><th>Log hash</th></tr></thead>
        <tbody>${fixtures}</tbody>
      </table>
    </section>`;

  document.getElementById('league-run').addEventListener('click', () => {
    state.leagueSeed = document.getElementById('league-seed').value.trim() || 'league-7';
    render();
  });
}

// --- Screen 4: Version comparison ---------------------------------------------

function compareSeeds(base) {
  const n = Number.parseInt(base, 10);
  if (Number.isFinite(n) && String(n) === String(base).trim()) return [String(n), String(n + 1), String(n + 2)];
  return [base, `${base}-2`, `${base}-3`];
}

function renderCompare(root) {
  const opponents = BUILTIN_BOTS
    .filter((bot) => bot.id !== state.versionX && bot.id !== state.versionY)
    .slice(0, 3)
    .map((bot) => bot.id);
  const seeds = compareSeeds(state.compareSeed);
  const result = compareBotVersions(state.versionX, state.versionY, opponents, seeds);
  const botX = findBuiltinBot(state.versionX);
  const botY = findBuiltinBot(state.versionY);
  const diff = result.difference;
  const matchupRows = result.matchups.map((m) => `
    <tr>
      <td>${esc(findBuiltinBot(m.opponentId).name)}</td>
      <td class="num">${esc(m.seed)}</td>
      <td class="num">${m.scoreX} <span style="color:var(--muted)">(opp ${m.opponentScoreVsX})</span></td>
      <td class="num">${m.scoreY} <span style="color:var(--muted)">(opp ${m.opponentScoreVsY})</span></td>
      <td class="num" style="font-weight:900;color:${m.scoreY - m.scoreX >= 0 ? 'var(--green)' : 'var(--coral)'}">${m.scoreY - m.scoreX >= 0 ? '+' : ''}${m.scoreY - m.scoreX}</td>
    </tr>`).join('');
  const changedRows = result.changedOrders.slice(0, 14).map((c) => `
    <tr>
      <td>${esc(findBuiltinBot(c.opponentId).name)}</td>
      <td class="num">${esc(c.seed)}</td>
      <td class="num">leg ${c.leg} · #${c.orderIndex + 1}</td>
      <td class="num">${c.size}u / ceil ${c.ceiling}</td>
      <td>${esc(c.before)} → <strong>${esc(c.after)}</strong></td>
    </tr>`).join('');

  root.innerHTML = `
    <h2 class="screen-title">Version comparison — did the new bot actually improve?</h2>
    <p class="screen-sub">${esc(botX.name)} and ${esc(botY.name)} each face the <strong>same three opponents</strong>
    (${opponents.map((id) => esc(findBuiltinBot(id).name)).join(', ')}) on the <strong>same seeds</strong>
    (${seeds.map(esc).join(', ')}), so every point of difference is the version change, not luck.</p>
    <div class="controls">
      <div class="field"><label for="compare-x">Version X (old)</label><select id="compare-x">${botOptions(state.versionX)}</select></div>
      <div class="field"><label for="compare-y">Version Y (new)</label><select id="compare-y">${botOptions(state.versionY)}</select></div>
      <div class="field"><label for="compare-seed">Base seed</label><input class="seed" id="compare-seed" value="${esc(state.compareSeed)}"></div>
      <button type="button" class="btn primary" id="compare-run">Run comparison</button>
    </div>
    <div class="grid-3" style="margin-top:14px">
      <section class="panel"><div class="score-caption">${esc(botX.name)} total</div><div class="diff-big">${result.totalX}</div>
        <div style="color:var(--muted)">${result.winsX} wins · ${result.drawsX} draws in ${result.matchups.length} duels</div></section>
      <section class="panel"><div class="score-caption">${esc(botY.name)} total</div><div class="diff-big">${result.totalY}</div>
        <div style="color:var(--muted)">${result.winsY} wins · ${result.drawsY} draws in ${result.matchups.length} duels</div></section>
      <section class="panel"><div class="score-caption">Difference (Y − X)</div>
        <div class="diff-big ${diff >= 0 ? 'pos' : 'neg'}">${diff >= 0 ? '+' : ''}${diff}</div>
        <div style="color:var(--muted)">${result.changedOrders.length} orders changed outcome</div></section>
    </div>
    <div class="grid-2" style="margin-top:14px">
      <section class="panel">
        <table class="data">
          <thead><tr><th>Opponent</th><th class="num">Seed</th><th class="num">${esc(botX.name)}</th><th class="num">${esc(botY.name)}</th><th class="num">Δ</th></tr></thead>
          <tbody>${matchupRows}</tbody>
        </table>
      </section>
      <section class="panel changed-list">
        <table class="data">
          <thead><tr><th>Changed orders</th><th class="num">Seed</th><th class="num">Where</th><th class="num">Order</th><th>X → Y</th></tr></thead>
          <tbody>${changedRows || '<tr><td colspan="5">No order changed outcome.</td></tr>'}</tbody>
        </table>
        ${result.changedOrders.length > 14 ? `<p style="color:var(--muted)">…and ${result.changedOrders.length - 14} more changed orders.</p>` : ''}
      </section>
    </div>`;

  document.getElementById('compare-run').addEventListener('click', () => {
    state.versionX = document.getElementById('compare-x').value;
    state.versionY = document.getElementById('compare-y').value;
    state.compareSeed = document.getElementById('compare-seed').value.trim() || '1101';
    render();
  });
}

// --- Screen 5: Developer -------------------------------------------------------

function renderDeveloper(root) {
  const log = runDuel(state.botA, state.botB, state.seed);
  root.innerHTML = `
    <h2 class="screen-title">Developer — write a bot, export a duel</h2>
    <p class="screen-sub">A bot is a JavaScript function that receives the <strong>visible state</strong>
    (order size and ceiling, your remaining capacity and score, orders left, revealed history,
    and a seeded <code>random()</code>) and returns an <strong>integer bid</strong> or <code>null</code> to pass.
    Valid bids are above cost (3/unit), at or below the ceiling, within capacity.
    Lowest valid bid wins; ties go to seat A. Add your bot to the built-in roster in
    <code>src/builtin-bots.js</code> and it appears on every screen.</p>
    <div class="grid-2">
      <section class="panel">
        <h3 style="margin-top:0">Bot interface</h3>
        <pre class="code">${esc(BOT_INTERFACE_EXAMPLE)}</pre>
        <p style="color:var(--muted)">Determinism rule: never call <code>Math.random()</code> or read the clock —
        use <code>visibleState.random()</code>, seeded from the duel seed, so replays stay exact.</p>
      </section>
      <section class="panel">
        <h3 style="margin-top:0">Export duel log (JSON)</h3>
        <p style="color:var(--muted);margin-top:0">Current arena duel: ${esc(findBuiltinBot(log.botA).name)} vs
        ${esc(findBuiltinBot(log.botB).name)}, seed ${esc(log.seed)}, hash #${esc(log.hash)}.
        The export holds all 30 orders, both legs, every bid and the totals.</p>
        <textarea class="log-box" id="export-box" readonly>${esc(exportDuelLogAsJson(log))}</textarea>
        <div class="transport">
          <button type="button" class="btn primary" id="export-download">Download JSON</button>
          <button type="button" class="btn" id="export-copy">Copy JSON</button>
        </div>
        <h3>Import duel log (JSON)</h3>
        <textarea class="log-box" id="import-box" placeholder="Paste an exported botarena-duel-log/v1 JSON here…"></textarea>
        <div class="transport">
          <button type="button" class="btn primary" id="import-run">Import &amp; open in Replay</button>
          <input type="file" id="import-file" accept="application/json,.json" aria-label="Import duel log file">
        </div>
        ${state.devMessage ? `<p class="message ${state.devMessageOk ? 'ok' : 'err'}">${esc(state.devMessage)}</p>` : ''}
      </section>
    </div>`;

  document.getElementById('export-download').addEventListener('click', () => downloadDuelLogJson(log));
  document.getElementById('export-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(exportDuelLogAsJson(log));
      state.devMessage = 'Duel log JSON copied to the clipboard.';
      state.devMessageOk = true;
    } catch {
      state.devMessage = 'Clipboard unavailable — select the JSON text and copy it manually.';
      state.devMessageOk = false;
    }
    render();
  });
  const doImport = (text) => {
    try {
      state.replayLog = importDuelLogFromJson(text);
      state.botA = state.replayLog.botA;
      state.botB = state.replayLog.botB;
      state.seed = state.replayLog.seed;
      state.replayIndex = 0;
      state.screen = 'replay';
      state.devMessage = '';
    } catch (error) {
      state.devMessage = error.message;
      state.devMessageOk = false;
    }
    render();
  };
  document.getElementById('import-run').addEventListener('click', () => {
    doImport(document.getElementById('import-box').value);
  });
  document.getElementById('import-file').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    if (file) doImport(await file.text());
  });
}

// --- shell ---------------------------------------------------------------------

const RENDERERS = {
  arena: renderArena,
  replay: renderReplay,
  leaderboard: renderLeaderboard,
  compare: renderCompare,
  developer: renderDeveloper,
};

function render() {
  if (!RENDERERS[state.screen]) state.screen = 'arena';
  document.querySelectorAll('.tabs button').forEach((button) => {
    button.classList.toggle('active', button.dataset.screen === state.screen);
  });
  RENDERERS[state.screen](document.getElementById('screen'));
}

document.querySelectorAll('.tabs button').forEach((button) => {
  button.addEventListener('click', () => {
    stopPlaying();
    state.screen = button.dataset.screen;
    render();
  });
});

render();
