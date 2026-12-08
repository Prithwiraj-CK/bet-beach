import type { ArenaScreenKind } from '@afterlife/shared';
import { nextDeadline, phaseLabel, timeLeft, type Leader, type LivePrice, type MarketStats, type MarketView } from '../net/arenaMarkets';

/** Everything the arena's screens show, gathered once per repaint. */
export interface ArenaView {
  now: number;
  offline: boolean;
  markets: MarketView[];
  featured: MarketView | null;
  round: MarketView | null;
  crowd: { yes: number; no: number };
  leaders: Leader[];
  stats: MarketStats | null;
  price: LivePrice | null;
}

export const C = {
  bg: '#05110e', panel: '#0b1f19', line: '#1d3b32', text: '#ecfff7', muted: '#8fb5a7',
  yes: '#2fe39a', no: '#ff5d73', gold: '#ffcf5a', teal: '#46e0c8',
};
const SANS = 'system-ui, -apple-system, "Segoe UI", sans-serif';

export const CANVAS_SIZE: Record<ArenaScreenKind, { width: number; height: number }> = {
  featured: { width: 1400, height: 560 },
  numbers: { width: 1008, height: 528 },
  round: { width: 1008, height: 528 },
  leaders: { width: 1300, height: 520 },
  markets: { width: 1300, height: 520 },
};

function fit(g: CanvasRenderingContext2D, text: string, max: number) {
  if (g.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 3 && g.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}

function wrap(g: CanvasRenderingContext2D, text: string, max: number, lines: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? line + ' ' + word : word;
    if (g.measureText(next).width <= max) { line = next; continue; }
    if (line) out.push(line);
    line = word;
    if (out.length === lines - 1) break;
  }
  const used = out.join(' ').split(/\s+/).filter(Boolean).length;
  const rest = text.split(/\s+/).slice(used).join(' ');
  if (rest) out.push(fit(g, rest, max));
  return out.slice(0, lines);
}

function text(g: CanvasRenderingContext2D, value: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = 'left') {
  g.font = font; g.fillStyle = color; g.textAlign = align; g.textBaseline = 'middle';
  g.fillText(value, x, y);
}

function pill(g: CanvasRenderingContext2D, label: string, x: number, y: number, color: string, align: 'left' | 'right' = 'left') {
  g.font = `700 26px ${SANS}`;
  const w = g.measureText(label).width + 36, left = align === 'right' ? x - w : x;
  g.fillStyle = color + '22'; g.strokeStyle = color; g.lineWidth = 2;
  g.beginPath(); g.roundRect(left, y - 22, w, 44, 22); g.fill(); g.stroke();
  text(g, label, left + w / 2, y + 1, `700 26px ${SANS}`, color, 'center');
}

function frame(g: CanvasRenderingContext2D, w: number, h: number, title: string, accent = C.teal) {
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#0a1d18'); bg.addColorStop(1, C.bg);
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  // A soft wash of the accent colour from the top, like light from the screen's edge.
  const wash = g.createRadialGradient(w / 2, -h * 0.2, 0, w / 2, -h * 0.2, w * 0.7);
  wash.addColorStop(0, accent + '30'); wash.addColorStop(1, accent + '00');
  g.fillStyle = wash; g.fillRect(0, 0, w, h);
  const glow = g.createLinearGradient(0, 0, w, 0);
  glow.addColorStop(0, accent + '00'); glow.addColorStop(0.5, accent + 'cc'); glow.addColorStop(1, accent + '00');
  g.fillStyle = glow; g.fillRect(0, 0, w, 5); g.fillRect(0, h - 3, w, 3);
  g.fillStyle = accent; g.beginPath(); g.arc(48, 46, 8, 0, Math.PI * 2); g.fill();
  text(g, title, 68, 47, `800 30px ${SANS}`, accent);
}

const money = (n: number) => (n >= 1000 ? (n / 1000).toFixed(1) + 'k' : n.toFixed(n >= 100 ? 0 : 2));
const lastCall = (m: MarketView | null, now: number) => !!m && m.phase === 'betting' && m.commitEnd - now < 60_000 && m.commitEnd > now;

/** The big screen above the YES/NO floor: one question, its odds, the pot and who is standing where. */
function paintFeatured(g: CanvasRenderingContext2D, v: ArenaView, w: number, h: number) {
  const m = v.featured, flash = lastCall(m, v.now) && Math.floor(v.now / 500) % 2 === 0;
  frame(g, w, h, 'CALL IT ARENA', flash ? C.gold : C.teal);
  if (flash) { g.strokeStyle = C.gold; g.lineWidth = 10; g.strokeRect(5, 5, w - 10, h - 10); }
  if (v.offline) { text(g, 'Markets are offline right now', w / 2, h / 2, `700 44px ${SANS}`, C.muted, 'center'); return; }
  if (!m) {
    const next = v.stats?.nextRoundAt, wait = next ? next - v.now : 0;
    text(g, 'NEXT SOL ROUND', w / 2, 150, `800 40px ${SANS}`, C.gold, 'center');
    text(g, wait > 1000 ? timeLeft(next, v.now) : 'starting…', w / 2, 250, `900 120px ${SANS}`, C.text, 'center');
    if (v.price) text(g, `SOL is $${v.price.price.toFixed(2)} right now · will it go up?`, w / 2, 350, `700 36px ${SANS}`, C.muted, 'center');
    g.fillStyle = C.panel; g.beginPath(); g.roundRect(40, 420, w - 80, 100, 18); g.fill();
    text(g, 'A new round every 5 minutes  ·  stand on YES (up) or NO (down)', w / 2, 470, `700 32px ${SANS}`, C.text, 'center');
    return;
  }
  const deadline = nextDeadline(m);
  pill(g, lastCall(m, v.now) ? 'LAST CALL' : phaseLabel(m).toUpperCase(), w - 40, 46, lastCall(m, v.now) ? C.gold : m.phase === 'betting' ? C.yes : C.teal, 'right');
  if (deadline) text(g, timeLeft(deadline, v.now), w - 40, 108, `800 54px ${SANS}`, lastCall(m, v.now) ? C.gold : C.text, 'right');
  g.font = `800 50px ${SANS}`;
  const lines = wrap(g, m.question, w - 380, 2);
  lines.forEach((l, i) => text(g, l, 40, 118 + i * 60, `800 50px ${SANS}`, C.text));
  // The odds bar, YES on the left.
  const y = 262, bh = 96, yes = Math.max(0, Math.min(100, m.chanceYes));
  g.fillStyle = C.no; g.beginPath(); g.roundRect(40, y, w - 80, bh, 18); g.fill();
  g.fillStyle = C.yes; g.beginPath(); g.roundRect(40, y, Math.max(36, (w - 80) * yes / 100), bh, 18); g.fill();
  text(g, `YES ${Math.round(yes)}%`, 70, y + bh / 2, `900 56px ${SANS}`, '#04140d');
  text(g, `NO ${Math.round(100 - yes)}%`, w - 70, y + bh / 2, `900 56px ${SANS}`, '#2a0309', 'right');
  // Pot, crowd and the live price for SOL/BTC rounds.
  const facts = [`POT ${money(m.stakes.pot)} test USDC`, `${m.stakes.people} IN`];
  if (m.jupiter && v.price) facts.push(`SOL NOW $${v.price.price.toFixed(2)}`, 'YES = UP');
  else if (m.price && v.price && v.price.symbol === m.price.symbol) facts.push(`${m.price.symbol} NOW $${v.price.price.toFixed(2)} · TARGET $${m.price.threshold}`);
  else if (m.price) facts.push(`TARGET $${m.price.threshold}`);
  text(g, facts.join('   ·   '), 40, 410, `700 32px ${SANS}`, C.muted);
  const action = m.phase === 'betting' ? 'stake' : m.tradable ? 'buy' : null;
  g.fillStyle = C.panel; g.fillRect(40, 450, w - 80, 80);
  text(g, `ON YES NOW: ${v.crowd.yes}`, 70, 490, `800 36px ${SANS}`, C.yes);
  text(g, `ON NO NOW: ${v.crowd.no}`, w - 70, 490, `800 36px ${SANS}`, C.no, 'right');
  text(g, action ? `Stand on a side · press F to ${action}` : m.phase === 'practice' ? 'Practice round · stakes returned · points only' : 'Settling · watch for the result', w / 2, 490, `600 28px ${SANS}`, C.text, 'center');
}

/** The window running now: the live SOL price and what Jupiter's own market makes of it. */
function paintRound(g: CanvasRenderingContext2D, v: ArenaView, w: number, h: number) {
  frame(g, w, h, 'RUNNING NOW · SOL 5 MIN', C.gold);
  const p = v.price, r = v.round;
  if (!p) { text(g, 'Waiting for the SOL price…', w / 2, h / 2, `600 36px ${SANS}`, C.muted, 'center'); return; }
  const fresh = p.ageSecs <= 60;
  text(g, `$${p.price.toFixed(2)}`, w / 2, 170, `900 120px ${SANS}`, C.text, 'center');
  text(g, `Pyth price · ${fresh ? 'updated' : 'stale,'} ${p.ageSecs}s ago`, w / 2, 258, `600 26px ${SANS}`, fresh ? C.teal : C.gold, 'center');
  if (!r || !r.jupiter) {
    text(g, 'The first round starts at the next 5-minute mark', w / 2, 380, `600 32px ${SANS}`, C.muted, 'center');
    return;
  }
  const up = r.jupiter.upChance, left = r.jupiter.end - v.now;
  text(g, r.question, w / 2, 340, `700 36px ${SANS}`, C.text, 'center');
  if (up !== null && left > 0) text(g, `Jupiter says UP ${Math.round(up * 100)}%`, w / 2, 400, `800 40px ${SANS}`, up >= 0.5 ? C.yes : C.no, 'center');
  text(g, left > 0 ? `Ends in ${timeLeft(r.jupiter.end, v.now)}` : 'Waiting for Jupiter’s result', w / 2, 470, `600 30px ${SANS}`, C.muted, 'center');
}

/** Traction, in public: every number here happened on Solana devnet through pm-AMM. */
function paintNumbers(g: CanvasRenderingContext2D, v: ArenaView, w: number, h: number) {
  frame(g, w, h, 'THE NUMBERS · ON-CHAIN', C.teal);
  const s = v.stats;
  if (!s) { text(g, 'Counting…', w / 2, h / 2, `600 36px ${SANS}`, C.muted, 'center'); return; }
  const cells: [string, string][] = [
    [String(s.traders), 'players who bet'], [String(s.markets), 'markets run'], [String(s.stakes.count + s.trades.count), 'bets & trades'],
    [money(s.stakes.usdc + s.trades.usdc), 'test USDC volume'], [String(s.payouts.count), 'wins paid'], [money(s.payouts.usdc), 'paid to winners'],
  ];
  cells.forEach(([big, small], i) => {
    const x = 40 + (i % 3) * ((w - 80) / 3), y = 110 + Math.floor(i / 3) * 170;
    g.fillStyle = C.panel; g.fillRect(x + 8, y, (w - 80) / 3 - 16, 150);
    text(g, big, x + (w - 80) / 6, y + 62, `900 64px ${SANS}`, C.text, 'center');
    text(g, small, x + (w - 80) / 6, y + 118, `600 24px ${SANS}`, C.muted, 'center');
  });
  text(g, `${s.inArenaNow} in the arena now · Solana devnet · pm-AMM`, w / 2, h - 34, `600 24px ${SANS}`, C.teal, 'center');
}

function paintLeaders(g: CanvasRenderingContext2D, v: ArenaView, w: number, h: number) {
  frame(g, w, h, 'LEADERBOARD · RIGHT CALL 1 PT · AGAINST THE CROWD 2 PTS', C.gold);
  if (!v.leaders.length) {
    text(g, 'Nobody on the board yet', w / 2, h / 2 - 20, `800 52px ${SANS}`, C.text, 'center');
    text(g, 'Win one question to take the top spot', w / 2, h / 2 + 40, `500 30px ${SANS}`, C.muted, 'center');
    return;
  }
  const cols = [70, 140, 760, 900, 1030, 1240];
  ['#', 'PLAYER', 'POINTS', 'HIT', 'STREAK', 'NET'].forEach((l, i) => text(g, l, cols[i], 100, `700 22px ${SANS}`, C.muted, i >= 2 ? 'right' : 'left'));
  v.leaders.slice(0, 7).forEach((p, i) => {
    const y = 150 + i * 52;
    if (i === 0) { g.fillStyle = C.gold + '22'; g.fillRect(40, y - 24, w - 80, 48); }
    text(g, String(i + 1), cols[0], y, `800 30px ${SANS}`, i === 0 ? C.gold : C.text);
    g.font = `700 30px ${SANS}`;
    text(g, fit(g, p.name, 560), cols[1], y, `700 30px ${SANS}`, C.text);
    text(g, String(p.points), cols[2], y, `800 30px ${SANS}`, C.gold, 'right');
    text(g, `${p.hitRate}%`, cols[3], y, `600 28px ${SANS}`, C.text, 'right');
    text(g, p.streak > 1 ? `🔥 ${p.streak}` : String(p.streak), cols[4], y, `600 28px ${SANS}`, C.text, 'right');
    text(g, `${p.net >= 0 ? '+' : ''}${p.net.toFixed(2)}`, cols[5], y, `700 28px ${SANS}`, p.net >= 0 ? C.yes : C.no, 'right');
  });
}

function paintMarkets(g: CanvasRenderingContext2D, v: ArenaView, w: number, h: number) {
  frame(g, w, h, 'ROUNDS · PRESS G TO JOIN', C.teal);
  const live = v.markets.filter((m) => m.phase !== 'closed').slice(0, 5);
  if (!live.length) { text(g, 'The next round opens in a moment', w / 2, h / 2, `700 44px ${SANS}`, C.muted, 'center'); return; }
  live.forEach((m, i) => {
    const y = 100 + i * 82;
    g.fillStyle = C.panel; g.fillRect(40, y, w - 80, 70);
    g.font = `700 30px ${SANS}`;
    text(g, fit(g, m.question, 760), 64, y + 35, `700 30px ${SANS}`, C.text);
    const d = nextDeadline(m);
    text(g, `${phaseLabel(m)}${d ? ' · ' + timeLeft(d, v.now) : ''}`, 1000, y + 35, `600 24px ${SANS}`, C.muted, 'right');
    text(g, `${Math.round(m.chanceYes)}% YES`, w - 64, y + 35, `800 30px ${SANS}`, m.chanceYes >= 50 ? C.yes : C.no, 'right');
  });
}

export function paintArenaScreen(kind: ArenaScreenKind, g: CanvasRenderingContext2D, v: ArenaView) {
  const { width: w, height: h } = CANVAS_SIZE[kind];
  g.save();
  if (kind === 'featured') paintFeatured(g, v, w, h);
  else if (kind === 'round') paintRound(g, v, w, h);
  else if (kind === 'numbers') paintNumbers(g, v, w, h);
  else if (kind === 'leaders') paintLeaders(g, v, w, h);
  else paintMarkets(g, v, w, h);
  g.restore();
}

/** Floor lettering and the floating "3 ON YES" counters. */
export function paintLabel(g: CanvasRenderingContext2D, w: number, h: number, value: string, color: string, sub = '') {
  g.clearRect(0, 0, w, h);
  text(g, value, w / 2, sub ? h * 0.4 : h / 2, `900 ${Math.round(h * (sub ? 0.46 : 0.7))}px ${SANS}`, color, 'center');
  if (sub) text(g, sub, w / 2, h * 0.82, `700 ${Math.round(h * 0.2)}px ${SANS}`, color, 'center');
}

/** The face of a YES or NO tower: the side, its live chance, who stands there and what is staked. */
export const PYLON_SIZE = { width: 512, height: 1100 };
export function paintPylon(g: CanvasRenderingContext2D, side: 'yes' | 'no', v: { featured: MarketView | null; crowd: { yes: number; no: number } }) {
  const { width: w, height: h } = PYLON_SIZE, color = side === 'yes' ? C.yes : C.no, m = v.featured;
  g.fillStyle = '#040b09'; g.fillRect(0, 0, w, h);
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, color + '40'); bg.addColorStop(0.35, '#07130f00'); bg.addColorStop(1, color + '18');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.save();
  g.shadowColor = color; g.shadowBlur = 40;
  text(g, side.toUpperCase(), w / 2, 170, `900 ${side === 'yes' ? 210 : 230}px ${SANS}`, color, 'center');
  g.restore();
  g.fillStyle = color; g.fillRect(60, 300, w - 120, 6);
  const live = m && (m.phase === 'betting' || m.tradable);
  if (live) {
    const chance = side === 'yes' ? m.chanceYes : 100 - m.chanceYes;
    text(g, `${Math.round(chance)}%`, w / 2, 430, `900 150px ${SANS}`, '#ffffff', 'center');
    text(g, 'CHANCE', w / 2, 530, `800 34px ${SANS}`, color, 'center');
    const staked = side === 'yes' ? m.stakes.yes : m.stakes.no;
    text(g, money(staked), w / 2, 660, `900 96px ${SANS}`, '#ffffff', 'center');
    text(g, 'TEST USDC ON ' + side.toUpperCase(), w / 2, 740, `800 30px ${SANS}`, color, 'center');
  } else {
    text(g, 'CALL IT', w / 2, 470, `900 80px ${SANS}`, '#ffffff', 'center');
    text(g, 'stand here when', w / 2, 580, `700 38px ${SANS}`, C.muted, 'center');
    text(g, 'a round starts', w / 2, 630, `700 38px ${SANS}`, C.muted, 'center');
  }
  const n = v.crowd[side];
  g.fillStyle = color + '22'; g.beginPath(); g.roundRect(50, 830, w - 100, 200, 28); g.fill();
  g.strokeStyle = color; g.lineWidth = 4; g.stroke();
  text(g, String(n), w / 2, 905, `900 110px ${SANS}`, color, 'center');
  text(g, n === 1 ? 'PERSON HERE' : 'PEOPLE HERE', w / 2, 990, `800 32px ${SANS}`, '#ffffff', 'center');
}

/** The glowing YES/NO floor tile: a soft gradient with a bright rim and chevrons pointing at the screen. */
export function paintPadTile(g: CanvasRenderingContext2D, w: number, h: number, color: string) {
  g.clearRect(0, 0, w, h);
  const fill = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.7);
  fill.addColorStop(0, color + '30'); fill.addColorStop(1, color + '70');
  g.fillStyle = fill; g.fillRect(0, 0, w, h);
  g.strokeStyle = color; g.lineWidth = 10; g.strokeRect(5, 5, w - 10, h - 10);
  g.strokeStyle = color + '55'; g.lineWidth = 3; g.strokeRect(28, 28, w - 56, h - 56);
  // Chevrons point along +u, which the tile maps toward the big screen.
  g.strokeStyle = color + '66'; g.lineWidth = 8; g.lineJoin = 'round';
  for (let i = 0; i < 3; i++) {
    const x = w * 0.42 + i * 46;
    g.beginPath(); g.moveTo(x, h * 0.36); g.lineTo(x + 34, h / 2); g.lineTo(x, h * 0.64); g.stroke();
  }
}
