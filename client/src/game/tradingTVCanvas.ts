import { GRAND_SUITE, TV_BAY_Z } from '@afterlife/shared';
import type { Hall, HallTVState, PerpsTVState, PredictTVState, TradingTab } from '../net/trading';

/**
 * The big screens in the Prediction Hall (west) and the Perps Arena (east), painted from the
 * trading service's public feed for each hall.
 *
 * Every number is real: live markets and prices from Jupiter, trades confirmed on chain. Nothing is
 * invented to look busy, and Jupiter's trader wallets never appear in full. Painting is animated
 * (live dots, a scrolling ticker, a sweep, countdowns), so every paint takes `now` and draws the
 * whole screen; GrandSuite decides how often each screen is repainted.
 */
export const TRADING_TV_SIZE = { width: 1280, height: 720 };
/** The four trading TVs of a hall. Each serves one player at a time; the other screens only show information. */
export const TV_KINDS = ['tv1', 'tv2', 'tv3', 'tv4'] as const;
export type TvKind = (typeof TV_KINDS)[number];
export type SuiteScreenKind = TvKind | 'pools' | 'guide' | 'ticker' | 'activity';
/** What a painter can draw: any screen, or the wide hall overview. */
export type PaintKind = SuiteScreenKind | 'desk';
export const isTV = (kind: string): kind is TvKind => (TV_KINDS as readonly string[]).includes(kind);
export const tvLabel = (kind: string) => 'TV ' + kind.slice(2);
export interface SuiteScreen { hall: Hall; kind: SuiteScreenKind; x: number; y: number; z: number; ry: number; width: number; height: number; canvas: { width: number; height: number }; tab: TradingTab }
const wide = TRADING_TV_SIZE, tall = { width: 640, height: 880 };
const { minX, maxX, minZ, maxZ, cx } = GRAND_SUITE;
/** The west hall's screens: four trading TVs side by side on the window wall, one board at each end, two portrait panels between the doors. */
const WEST: Omit<SuiteScreen, 'hall' | 'tab'>[] = [
  // Numbered left to right as a player facing the wall sees them (their left is south here).
  ...TV_KINDS.map((kind, i) => ({ kind, x: minX + 0.4, y: 3.7, z: TV_BAY_Z[3 - i], ry: Math.PI / 2, width: 11, height: 6.1875, canvas: wide })),
  { kind: 'pools', x: cx, y: 3.6, z: minZ + 0.4, ry: 0, width: 10.1, height: 5.68, canvas: wide },
  { kind: 'guide', x: cx, y: 3.6, z: maxZ - 0.4, ry: Math.PI, width: 10.1, height: 5.68, canvas: wide },
  { kind: 'ticker', x: maxX - 0.3, y: 3.4, z: -35.1, ry: -Math.PI / 2, width: 3.6, height: 4.95, canvas: tall },
  { kind: 'activity', x: maxX - 0.3, y: 3.4, z: -14.85, ry: -Math.PI / 2, width: 3.6, height: 4.95, canvas: tall },
];
const TABS: Record<Hall, Record<SuiteScreenKind, TradingTab>> = {
  predict: { tv1: 'markets', tv2: 'markets', tv3: 'markets', tv4: 'markets', pools: 'markets', guide: 'wallet', ticker: 'forecast', activity: 'bets' },
  perps: { tv1: 'trade', tv2: 'trade', tv3: 'trade', tv4: 'trade', pools: 'trade', guide: 'wallet', ticker: 'trade', activity: 'positions' },
};
/** Both halls' screens. The Perps Arena mirrors the Prediction Hall across x = 0. */
export const SUITE_SCREENS: SuiteScreen[] = [
  ...WEST.map((s) => ({ ...s, hall: 'predict' as const, tab: TABS.predict[s.kind] })),
  // Mirrored, a player's left is north, so the TVs are numbered from the other end.
  ...WEST.map((s) => ({ ...s, hall: 'perps' as const, x: -s.x, ry: -s.ry, z: isTV(s.kind) ? TV_BAY_Z[TV_KINDS.indexOf(s.kind)] : s.z, tab: TABS.perps[s.kind] })),
];
/** Whether (x, z) is in front of a screen, as far back as its sofa. `slack` widens the reach (to keep a desk open a little longer). */
export function screenReach(s: SuiteScreen, x: number, z: number, slack = 1): boolean {
  const nx = Math.sin(s.ry), nz = Math.cos(s.ry), dx = x - s.x, dz = z - s.z;
  const front = dx * nx + dz * nz, side = Math.abs(dx * nz - dz * nx);
  return front > 0 && front <= 11 * slack && side <= (s.width / 2 + 1.5) * slack;
}
/** The trading TV a player at (x, z) is standing at. Where two reach, the one more directly ahead. */
export function screenAt(x: number, z: number): SuiteScreen | null {
  let best: SuiteScreen | null = null;
  for (const s of SUITE_SCREENS) if (isTV(s.kind) && screenReach(s, x, z) && (!best || Math.abs(z - s.z) < Math.abs(z - best.z))) best = s;
  return best;
}
/** The hall whose row of TVs a player is in front of, where the TV list can be opened. */
export function tvLoungeAt(x: number, z: number): Hall | null {
  const front = Math.abs(x) - (-minX - 0.4);
  if (z < TV_BAY_Z[0] - 7 || z > TV_BAY_Z[3] + 7 || front >= 0 || front < -13) return null;
  return x < 0 ? 'predict' : 'perps';
}

export interface TradingTVPalette { background: string; panel: string; text: string; muted: string; accent: string; warn: string; ok: string }
export interface TradingTVData { state: HallTVState | null; error: string | null }

/** Neon colours: cyan and violet for predictions, gold, orange and red for perps; green is money in, red is risk. */
export const NEON = {
  bg0: '#0a1014', bg1: '#10191e', ink: '#ecf3f5', dim: '#b0bfc6', faint: '#7c909a',
  orange: '#ff8a3d', pink: '#ff3d9a', violet: '#b2d985', cyan: '#39bdd5', green: '#3dffa8', red: '#ff5a76', gold: '#ffd166',
  card: '#10191e', edge: '#34434c',
};
/** The current hall's brand gradient, set at the start of each paint. */
let BRAND: [string, string, string] = [NEON.cyan, NEON.violet, NEON.pink];
const BRANDS: Record<Hall, [string, string, string]> = { predict: [NEON.cyan, NEON.violet, NEON.pink], perps: [NEON.gold, NEON.orange, NEON.red] };

export function agoText(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  return s < 10 ? 'just now' : s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`;
}

export const usd = (v: number) => {
  const a = Math.abs(v);
  return a >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : a >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : a >= 1e4 ? `$${Math.round(v / 1e3)}k` : a >= 1e3 ? `$${(v / 1e3).toFixed(1)}k` : `$${v.toFixed(a < 100 ? 2 : 0)}`;
};
/** Prices: $72.54, $3,412, $96,250. */
export const price = (v: number) => (v >= 1000 ? `$${Math.round(v).toLocaleString('en-US')}` : `$${v.toFixed(2)}`);
const pct = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};
/** A Forecast side's price, or null before the round opens. */
const sidePrice = (m: { buyYesUsd: number } | null | undefined) => (m && m.buyYesUsd > 0 ? m.buyYesUsd : null);
/** The countdown ring: share of the 15-minute round left, or of the hour before the next one. */
const ringShare = (left: number, span: number) => Math.max(0, Math.min(100, (left / Math.max(span, 1)) * 100));

const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

// ---------- drawing kit ----------

type Ctx = CanvasRenderingContext2D;
function kit(ctx: Ctx, now: number) {
  const font = (size: number, weight = 400) => (ctx.font = `${weight} ${size}px ${FONT}`);
  const text = (value: string, x: number, y: number, size: number, fill: string | CanvasGradient = NEON.ink, weight = 400, align: CanvasTextAlign = 'left') => {
    ctx.fillStyle = fill; font(size, weight); ctx.textAlign = align; ctx.fillText(value, x, y);
  };
  const width = (value: string, size: number, weight = 400) => { font(size, weight); return ctx.measureText(value).width; };
  /** Shrinks to fit `max` pixels. */
  const fit = (value: string, x: number, y: number, size: number, max: number, fill: string | CanvasGradient = NEON.ink, weight = 400, align: CanvasTextAlign = 'left') => {
    const w = width(value, size, weight);
    text(value, x, y, w > max ? Math.max(10, Math.floor((size * max) / w)) : size, fill, weight, align);
  };
  /** Wraps to at most `lines` lines; the last one ends with … when cut. Returns the y after the text. */
  const wrap = (value: string, x: number, y: number, maxWidth: number, size: number, lines: number, fill = NEON.ink, weight = 400) => {
    font(size, weight);
    const words = value.split(' '), out: string[] = [];
    let line = '';
    for (const w of words) {
      const next = line ? line + ' ' + w : w;
      if (ctx.measureText(next).width > maxWidth && line) { out.push(line); line = w; } else line = next;
    }
    if (line) out.push(line);
    if (out.length > lines) { out.length = lines; out[lines - 1] = out[lines - 1].replace(/\s*\S*$/, '') + '…'; }
    out.forEach((l, i) => text(l, x, y + i * size * 1.25, size, fill, weight));
    return y + out.length * size * 1.25;
  };
  const linear = (x0: number, y0: number, x1: number, y1: number, stops: [number, string][], fallback: string): string | CanvasGradient => {
    const g = ctx.createLinearGradient?.(x0, y0, x1, y1);
    if (!g || typeof g.addColorStop !== 'function') return fallback;
    for (const [at, c] of stops) g.addColorStop(at, c);
    return g;
  };
  const round = (x: number, y: number, w: number, h: number, r: number) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  };
  /** A glassy card with a neon edge. */
  const card = (x: number, y: number, w: number, h: number, edge: string = NEON.edge, fill = NEON.card) => {
    round(x, y, w, h, 18); ctx.fillStyle = fill; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = edge; ctx.stroke();
  };
  /** A rounded label; returns its width. */
  const chip = (label: string, x: number, y: number, colour: string, size = 20, solid = false) => {
    const w = width(label, size, 700) + size * 1.1, h = size * 1.6;
    round(x, y - h * 0.72, w, h, h / 2);
    ctx.fillStyle = solid ? colour : 'rgba(255,255,255,0.06)'; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = colour; ctx.stroke();
    text(label, x + w / 2, y, size, solid ? NEON.bg0 : colour, 700, 'center');
    return w;
  };
  const glow = (colour: string, blur: number, draw: () => void) => {
    ctx.save(); ctx.shadowColor = colour; ctx.shadowBlur = 0; draw(); ctx.restore();
  };
  /** 0..1, a slow breath for live dots and highlights. */
  const pulse = (periodMs = 1600, phase = 0) => 0.5 + 0.5 * Math.sin(((now + phase) / periodMs) * Math.PI * 2);
  const dot = (x: number, y: number, r: number, colour: string, breathe = true) => {
    const a = breathe ? 0.35 + 0.65 * pulse() : 1;
    ctx.save(); ctx.globalAlpha = a * 0.35; ctx.fillStyle = colour; ctx.beginPath(); ctx.arc(x, y, r * 2.2, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  };
  /** A price line with a soft fill under it. Optional band shades the pick's SOL range below the last price. */
  const spark = (values: number[], x: number, y: number, w: number, h: number, colour: string, bandPct?: number) => {
    const v = values.filter((n) => Number.isFinite(n) && n > 0);
    if (v.length < 2) return;
    const last = v[v.length - 1];
    let lo = Math.min(...v), hi = Math.max(...v);
    if (bandPct) lo = Math.min(lo, last * (1 - bandPct / 100));
    if (hi <= lo) hi = lo * 1.01;
    const px = (i: number) => x + (i / (v.length - 1)) * w, py = (n: number) => y + h - ((n - lo) / (hi - lo)) * h;
    if (bandPct) {
      const top = py(last), bottom = py(last * (1 - bandPct / 100));
      ctx.fillStyle = linear(0, top, 0, bottom, [[0, 'rgba(69,230,255,0.28)'], [1, 'rgba(69,230,255,0.04)']], 'rgba(69,230,255,0.15)');
      ctx.fillRect(x, top, w, Math.max(2, bottom - top));
      ctx.setLineDash?.([6, 6]); ctx.strokeStyle = 'rgba(69,230,255,0.7)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x, bottom); ctx.lineTo(x + w, bottom); ctx.stroke(); ctx.setLineDash?.([]);
    }
    ctx.beginPath(); ctx.moveTo(px(0), py(v[0]));
    for (let i = 1; i < v.length; i++) ctx.lineTo(px(i), py(v[i]));
    ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath();
    ctx.fillStyle = linear(0, y, 0, y + h, [[0, colour + '55'], [1, colour + '00']], 'rgba(255,255,255,0.05)'); ctx.fill();
    ctx.beginPath(); ctx.moveTo(px(0), py(v[0]));
    for (let i = 1; i < v.length; i++) ctx.lineTo(px(i), py(v[i]));
    ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.strokeStyle = colour; ctx.stroke();
    dot(px(v.length - 1), py(last), 5, colour);
  };
  /** A ring that fills to `value` of 100. */
  const ring = (value: number, x: number, y: number, r: number, colour: string, label: string, centre = String(Math.round(value))) => {
    ctx.lineWidth = 10; ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,0.09)'; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = colour; ctx.beginPath(); ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * Math.max(0, Math.min(100, value))) / 100); ctx.stroke();
    ctx.lineCap = 'butt';
    fit(centre, x, y + 8, 38, r * 1.6, NEON.ink, 800, 'center');
    text(label, x, y + 30, 12, NEON.dim, 800, 'center');
  };
  /** A horizontal bar, `fraction` full. */
  const bar = (fraction: number, x: number, y: number, w: number, h: number, colour: string | CanvasGradient) => {
    round(x, y, w, h, h / 2); ctx.fillStyle = 'rgba(255,255,255,0.07)'; ctx.fill();
    const f = Math.max(0, Math.min(1, fraction));
    if (f > 0) { round(x, y, Math.max(h, w * f), h, h / 2); ctx.fillStyle = colour; ctx.fill(); }
  };
  const brand = (x0: number, x1: number) => linear(x0, 0, x1, 0, [[0, BRAND[0]], [0.5, BRAND[1]], [1, BRAND[2]]], BRAND[1]);
  return { text, width, fit, wrap, linear, round, card, chip, glow, pulse, dot, spark, ring, bar, brand };
}

/** Night-sky gradient, a synthwave floor grid and a slow light sweep. */
function backdrop(ctx: Ctx, W: number, H: number, now: number, k: ReturnType<typeof kit>) {
  ctx.fillStyle = k.linear(0, 0, 0, H, [[0, NEON.bg0], [0.65, NEON.bg1], [1, '#24104a']], NEON.bg0);
  ctx.fillRect(0, 0, W, H);
  // Floor grid, scrolling slowly toward the viewer.
  ctx.save();
  ctx.globalAlpha = 0.22; ctx.strokeStyle = NEON.violet; ctx.lineWidth = 1;
  const horizon = H * 0.78, vx = W / 2;
  for (let i = -12; i <= 12; i++) { ctx.beginPath(); ctx.moveTo(vx + i * 18, horizon); ctx.lineTo(vx + i * W * 0.16, H); ctx.stroke(); }
  const shift = (now / 2400) % 1;
  for (let i = 0; i < 7; i++) {
    const t = (i + shift) / 7, y = horizon + (H - horizon) * t * t;
    ctx.globalAlpha = 0.08 + 0.22 * t; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
  ctx.restore();
  // A soft diagonal sweep every few seconds.
  const sweep = ((now / 5200) % 1.6) - 0.3;
  if (sweep > -0.3 && sweep < 1.3) {
    const sx = sweep * W;
    ctx.save(); ctx.globalAlpha = 0.07;
    ctx.fillStyle = k.linear(sx - 160, 0, sx + 160, 0, [[0, 'rgba(255,255,255,0)'], [0.5, '#ffffff'], [1, 'rgba(255,255,255,0)']], 'rgba(255,255,255,0)');
    ctx.fillRect(sx - 160, 0, 320, H); ctx.restore();
  }
}

/** Title on the left, LIVE (or OFFLINE) on the right. */
function header(ctx: Ctx, k: ReturnType<typeof kit>, W: number, title: string, live: boolean, label: string, size = 42) {
  k.glow(BRAND[1], 18, () => k.fit(title, 44, 72, size, W * 0.6, k.brand(44, 44 + W * 0.55), 900));
  const text = live ? 'LIVE · ' + label : 'OFFLINE';
  const w = k.width(text, 22, 800);
  ctx.fillStyle = live ? NEON.green : NEON.faint;
  k.dot(W - 60 - w, 64, 8, live ? NEON.green : NEON.faint, live);
  k.text(text, W - 44, 72, 22, live ? NEON.green : NEON.dim, 800, 'right');
}

/** "Nobody at the desk" or who is there and what they are doing; the club's own latest trades below. */
function deskAndTrades(ctx: Ctx, k: ReturnType<typeof kit>, s: HallTVState, now: number, x: number, y: number, w: number, deskH: number, tradesH: number, sideBySide = false) {
  const dw = sideBySide ? (w - 16) / 2 : w;
  k.card(x, y, dw, deskH);
  k.text('AT THE DESK', x + 24, y + 38, 18, NEON.dim, 800);
  if (s.presenter) {
    ctx.fillStyle = NEON.green; k.dot(x + dw - 30, y + 32, 6, NEON.green);
    k.glow(NEON.cyan, 14, () => k.fit(s.presenter!.name, x + 24, y + 86, 40, dw - 48, NEON.cyan, 800));
    const after = k.wrap(s.presenter.line, x + 24, y + 120, dw - 48, 22, 2);
    if (s.presenter.detail) k.wrap(s.presenter.detail, x + 24, after + 4, dw - 48, 17, 2, NEON.gold);
    if (s.alsoAtDesk.length) k.fit(`Also at the desk: ${s.alsoAtDesk.join(', ')}`, x + 24, y + deskH - 16, 16, dw - 48, NEON.dim);
  } else {
    k.wrap('Nobody is trading right now. Walk up to a screen and press T to use it.', x + 24, y + 78, dw - 48, 24, 3, NEON.dim);
    if (s.alsoAtDesk.length) k.fit(`At other screens: ${s.alsoAtDesk.join(', ')}`, x + 24, y + deskH - 16, 16, dw - 48, NEON.dim);
  }
  const tx = sideBySide ? x + dw + 16 : x, ty = sideBySide ? y : y + deskH + 14, th = sideBySide ? deskH : tradesH;
  k.card(tx, ty, dw, th);
  k.text('LATEST TRADES IN THE HALL', tx + 24, ty + 38, 18, NEON.dim, 800);
  if (!s.events.length) k.text('No trades yet', tx + 24, ty + 84, 24, NEON.faint, 600);
  const rows = Math.max(1, Math.floor((th - 56) / 62));
  s.events.slice(0, rows).forEach((e, i) => {
    const ey = ty + 78 + i * 62, fresh = now - e.at < 8000;
    const draw = () => k.fit(e.name, tx + 24, ey, 22, dw - 170, fresh ? NEON.green : NEON.ink, 700);
    if (fresh) k.glow(NEON.green, 16, draw); else draw();
    k.text(agoText(e.at, now), tx + dw - 24, ey, 17, NEON.dim, 500, 'right');
    k.fit(e.line, tx + 24, ey + 26, 18, dw - 48, NEON.green, 500);
  });
}

/** A strip of items scrolling right to left along the bottom of a main screen. */
function marquee(ctx: Ctx, k: ReturnType<typeof kit>, label: string, note: string, items: { head: string; sub: string; subColour: string; tail?: string; tailColour?: string }[], x: number, y: number, w: number, h: number, now: number) {
  k.card(x, y, w, h, NEON.edge, 'rgba(10,6,30,0.7)');
  k.text(label, x + 24, y + 34, 16, NEON.dim, 800);
  k.text(note, x + w - 24, y + 34, 14, NEON.faint, 500, 'right');
  if (!items.length) { k.text('Waiting for Jupiter…', x + w / 2, y + 82, 24, NEON.dim, 500, 'center'); return; }
  const sized = items.map((it) => ({ it, width: Math.max(k.width(it.head, 24, 800), k.width(it.sub, 18, 800) + (it.tail ? 12 + k.width(it.tail, 16, 700) : 0)) + 60 }));
  const total = sized.reduce((a, i) => a + i.width, 0);
  const offset = total > w - 40 ? ((now / 1000) * 70) % total : 0;
  ctx.save();
  ctx.beginPath(); ctx.rect(x + 12, y + 40, w - 24, h - 44); ctx.clip();
  for (let lap = 0; lap < (offset ? 2 : 1); lap++) {
    let ix = x + 24 - offset + lap * total;
    for (const { it, width } of sized) {
      if (ix < x + w && ix + width > x) {
        k.text(it.head, ix, y + 76, 24, NEON.ink, 800);
        k.text(it.sub, ix, y + 102, 18, it.subColour, 800);
        if (it.tail) k.text(it.tail, ix + k.width(it.sub, 18, 800) + 12, y + 102, 16, it.tailColour ?? NEON.dim, 700);
        ctx.fillStyle = NEON.faint; ctx.fillRect(ix + width - 26, y + 58, 2, 40);
      }
      ix += width;
    }
  }
  ctx.restore();
}

// ---------- entry points ----------

/** Paints one screen. The hall comes from the screen; `data` is that hall's feed. */
export function paintSuiteScreen(kind: PaintKind, ctx: Ctx, data: TradingTVData, now: number, _palette?: TradingTVPalette, hall: Hall = data.state?.hall ?? 'predict') {
  BRAND = BRANDS[hall];
  const use = data.state?.stations?.[kind];
  const { width: W, height: H } = kind === 'ticker' || kind === 'activity' ? tall : wide;
  if (use && kind !== 'desk') return paintInUse(ctx, hall, kind, use, W, H, now);
  const k = kit(ctx, now), s = data.state, live = !!s && !data.error;
  backdrop(ctx, W, H, now, k);
  if (kind === 'desk' && s?.stations) {
    // The main screen lists who is at the other screens rather than showing one player.
    const others = Object.values(s.stations).flatMap((u) => (u?.name ? [u.name] : []));
    data = { error: data.error, state: { ...s, presenter: null, alsoAtDesk: others } as HallTVState };
  }
  const st = data.state;
  if (!st || st.hall !== hall) {
    header(ctx, k, W, hall === 'perps' ? 'PERPS ARENA' : 'PREDICTION HALL', false, '', W > 800 ? 44 : 34);
    k.text(data.error ?? 'Connecting to the trading desk…', W / 2, H / 2, W > 800 ? 32 : 26, NEON.dim, 500, 'center');
    return;
  }
  if (st.hall === 'predict') return paintPredict(kind, ctx, k, st, live, W, H, now);
  return paintPerps(kind, ctx, k, st, live, W, H, now);
}

// ---------- Prediction Hall ----------

function paintPredict(kind: PaintKind, ctx: Ctx, k: ReturnType<typeof kit>, s: PredictTVState, live: boolean, W: number, H: number, now: number) {
  if (kind === 'desk') {
    header(ctx, k, W, 'PREDICTION HALL', live, 'Jupiter Prediction', 44);
    let top = 104;
    if (!s.trading) { k.text('Real trading is off on this server: browsing only', 44, 112, 22, NEON.gold, 600); top = 128; }
    const hx = 40, hw = 770, hh = 548 - top;
    k.card(hx, top, hw, hh, NEON.cyan + '99');
    if (s.forecast) forecastHero(ctx, k, s.forecast, hx, top, hw, hh, now);
    else hotMarket(k, s, hx, top, hw, hh);
    deskAndTrades(ctx, k, s, now, 832, top, 408, 232, 548 - top - 246);
    const items = s.markets.slice(0, 10).flatMap((e) => (e.markets[0] ? [{ head: e.title.slice(0, 30), sub: `${e.markets[0].title.slice(0, 18)} YES ${Math.round(e.markets[0].yes * 100)}%`, subColour: NEON.green, tail: usd(e.volume24hUsd) + ' 24h' }] : []));
    marquee(ctx, k, 'LIVE ON JUPITER', 'live odds · not advice', items, 40, 566, W - 80, 118, now);
    return;
  }
  if (kind === 'pools') {
    header(ctx, k, W, 'LEADERBOARD', live, 'test money', 40);
    k.text('Hall players ranked by profit on finished bets. It updates by itself.', 44, 112, 20, NEON.dim, 600);
    const leaders = s.leaders ?? [];
    if (!leaders.length) {
      k.text('No finished bets yet', W / 2, H / 2 - 20, 40, NEON.ink, 800, 'center');
      k.text('Bet with test money at a TV. When your market ends, your name goes up here.', W / 2, H / 2 + 30, 22, NEON.dim, 600, 'center');
    }
    const medal = [NEON.gold, '#d8dcef', '#e59a5b'];
    leaders.slice(0, 6).forEach((p, i) => {
      const y = 134 + i * 88;
      k.card(40, y, W - 80, 78, i === 0 ? NEON.gold + 'aa' : NEON.edge, i === 0 ? 'rgba(255,209,102,0.07)' : NEON.card);
      ctx.fillStyle = medal[i] ?? 'rgba(255,255,255,0.12)'; ctx.beginPath(); ctx.arc(88, y + 39, 24, 0, Math.PI * 2); ctx.fill();
      k.text(String(i + 1), 88, y + 48, 24, i < 3 ? NEON.bg0 : NEON.ink, 900, 'center');
      k.fit(p.name, 138, y + 51, 34, 520, NEON.ink, 800);
      k.text(`won ${p.wins} of ${p.bets}`, 880, y + 48, 22, NEON.dim, 700, 'right');
      const up = p.pnlUsd >= 0;
      k.text(`${up ? '+' : '−'}${usd(Math.abs(p.pnlUsd))}`, W - 70, y + 52, 36, up ? NEON.green : NEON.red, 900, 'right');
    });
    const a = 0.55 + 0.45 * k.pulse(1400);
    ctx.save(); ctx.globalAlpha = a;
    k.text('▶  Walk up to a TV and press T to place a bet', W / 2, H - 22, 22, NEON.cyan, 800, 'center');
    ctx.restore();
    return;
  }
  if (kind === 'guide') {
    guide(ctx, k, W, H, live, s.trading, 'BET IN UNDER A MINUTE', [
      ['Sign in', 'Click this screen, enter your email, type the code (Privy)'],
      ['Fund', 'Send SOL to your game wallet, then “Get USDC” in one tap'],
      ['Pick', 'Choose a market and YES or NO, from 5 USDC'],
      ['Confirm', 'Check the total first; Jupiter fills it on Solana'],
    ], 'Real USDC on Solana. 18+. You can lose what you stake.');
    return;
  }
  if (kind === 'ticker') {
    k.glow(NEON.cyan, 16, () => k.text('BTC 15 MIN', 36, 70, 44, k.brand(36, 320), 900));
    ctx.fillStyle = live ? NEON.green : NEON.faint; k.dot(W - 44, 56, 8, live ? NEON.green : NEON.faint, live);
    k.text('Jupiter Forecast · Chainlink BTC/USD', 36, 102, 17, NEON.dim, 600);
    const r = s.forecast;
    if (!r) return k.text('No round open right now', W / 2, H / 2, 26, NEON.dim, 500, 'center');
    const up = sidePrice(r.up), down = sidePrice(r.down);
    const open = now >= r.openTime, left = (open ? r.closeTime : r.openTime) - now;
    k.ring(ringShare(left, open ? r.closeTime - r.openTime : 3_600_000), W / 2, 270, 110, open ? NEON.cyan : NEON.violet, open ? 'CLOSES IN' : 'NEXT ROUND IN', clock(left));
    k.text(open ? 'Round live: pick a side' : 'Prices appear when the round opens', W / 2, 432, 20, open ? NEON.green : NEON.gold, 700, 'center');
    for (const [label, p, colour, y] of [['UP', up, NEON.green, 470], ['DOWN', down, NEON.red, 640]] as const) {
      k.card(24, y, W - 48, 150, colour + 'aa', colour === NEON.green ? 'rgba(61,255,168,0.08)' : 'rgba(255,90,118,0.08)');
      k.glow(colour, 18, () => k.text(label, 52, y + 70, 54, colour, 900));
      k.text(p ? `${Math.round(p * 100)}¢` : '—', W - 52, y + 70, 54, NEON.ink, 900, 'right');
      k.text(p ? `pays ${(1 / p).toFixed(2)}× if right` : 'price when the round opens', W - 52, y + 112, 20, NEON.dim, 700, 'right');
      if (p) k.bar(p, 52, y + 120, W - 260, 10, colour);
    }
    return;
  }
  // activity: what is trading on Jupiter right now, and the hall's own trades.
  k.glow(NEON.green, 16, () => k.text('LIVE ON JUPITER', 36, 70, 40, NEON.green, 900));
  ctx.fillStyle = live ? NEON.green : NEON.faint; k.dot(W - 44, 56, 8, live ? NEON.green : NEON.faint, live);
  let y = 100;
  for (const e of s.events.slice(0, 2)) {
    const fresh = now - e.at < 8000;
    k.card(24, y, W - 48, 96, fresh ? NEON.green : NEON.cyan + 'aa', fresh ? 'rgba(61,255,168,0.12)' : 'rgba(69,230,255,0.06)');
    k.fit(`★ ${e.name}`, 48, y + 40, 26, W - 220, NEON.cyan, 800);
    k.text(agoText(e.at, now), W - 48, y + 40, 16, NEON.dim, 600, 'right');
    k.fit(e.line, 48, y + 76, 20, W - 96, NEON.green, 600);
    y += 108;
  }
  k.text('TRADES ACROSS JUPITER', 36, y + 24, 16, NEON.dim, 800);
  y += 40;
  if (!s.trades.length) return k.text('Waiting for trades…', W / 2, y + 60, 24, NEON.dim, 500, 'center');
  const rows = Math.max(1, Math.floor((H - y - 10) / 92));
  s.trades.slice(0, rows).forEach((t, i) => {
    const ry = y + i * 92;
    k.card(24, ry, W - 48, 80);
    k.text(`${t.action} ${t.side.toUpperCase()}`, 48, ry + 34, 20, t.side === 'yes' ? NEON.green : NEON.red, 900);
    k.text(usd(t.usd), W - 48, ry + 34, 22, NEON.ink, 800, 'right');
    k.fit([t.marketTitle, t.eventTitle].filter(Boolean).join(' · '), 48, ry + 64, 18, W - 96, NEON.dim, 600);
  });
}

/** The current BTC round: UP against DOWN, with the countdown. */
function forecastHero(ctx: Ctx, k: ReturnType<typeof kit>, r: NonNullable<PredictTVState['forecast']>, x: number, y: number, w: number, h: number, now: number) {
  const open = now >= r.openTime, left = (open ? r.closeTime : r.openTime) - now;
  let cx2 = x + 28;
  cx2 += k.chip('⚡ BTC · 15 MIN ROUND', cx2, y + 46, NEON.cyan, 18, true) + 12;
  k.chip('JUPITER FORECAST', cx2, y + 46, NEON.violet, 16);
  k.ring(ringShare(left, open ? r.closeTime - r.openTime : 3_600_000), x + w - 96, y + 112, 58, open ? NEON.cyan : NEON.violet, open ? 'CLOSES IN' : 'OPENS IN', clock(left));
  k.glow(NEON.cyan, 20, () => k.fit('Will Bitcoin close UP or DOWN?', x + 28, y + 118, 44, w - 230, NEON.ink, 900));
  k.text(open ? 'Round live now: pick a side before it closes' : `Next round opens in ${clock(left)}`, x + 28, y + 158, 22, open ? NEON.dim : NEON.gold, 700);
  const upP = sidePrice(r.up), downP = sidePrice(r.down);
  const up = upP ?? 0.5, down = downP ?? 0.5, total = up + down || 1;
  const bx = x + 28, bw = w - 56, by = y + 196;
  k.round(bx, by, bw, 64, 18); ctx.fillStyle = 'rgba(255,90,118,0.85)'; ctx.fill();
  k.round(bx, by, Math.max(64, bw * (up / total)), 64, 18); ctx.fillStyle = 'rgba(61,255,168,0.9)'; ctx.fill();
  k.text(upP ? `UP ${Math.round(upP * 100)}¢` : 'UP', bx + 22, by + 44, 30, NEON.bg0, 900);
  k.text(downP ? `DOWN ${Math.round(downP * 100)}¢` : 'DOWN', bx + bw - 22, by + 44, 30, NEON.bg0, 900, 'right');
  k.wrap('Buy the side you think BTC lands on. A winning contract pays $1, so 54¢ returns about 1.85×. Settled automatically from Chainlink’s BTC/USD price.', x + 28, by + 104, w - 56, 20, 3, NEON.ink, 500);
  k.text('Live prices from Jupiter. Not advice: you can lose your stake.', x + 28, y + h - 18, 14, NEON.faint, 500);
}

/** No BTC round: the biggest trending market instead. */
function hotMarket(k: ReturnType<typeof kit>, s: PredictTVState, x: number, y: number, w: number, h: number) {
  const e = s.markets[0];
  k.chip('PERPS MARKET', x + 28, y + 46, NEON.pink, 18, true);
  if (!e) { k.text('Markets unavailable right now', x + w / 2, y + h / 2, 28, NEON.dim, 500, 'center'); return; }
  k.fit(e.title, x + 28, y + 120, 48, w - 56, NEON.ink, 900);
  e.markets.slice(0, 3).forEach((m, i) => {
    const my = y + 170 + i * 72;
    k.fit(m.title, x + 28, my + 22, 24, 360, NEON.ink, 700);
    k.bar(m.yes, x + 400, my + 6, w - 560, 20, NEON.green);
    k.text(`${Math.round(m.yes * 100)}%`, x + w - 28, my + 24, 28, NEON.green, 900, 'right');
  });
  k.text(`${usd(e.volume24hUsd)} traded in 24h · ${usd(e.volumeUsd)} all time`, x + 28, y + h - 46, 20, NEON.green, 800);
  k.text('Live prices from Jupiter. Not advice: you can lose your stake.', x + 28, y + h - 18, 14, NEON.faint, 500);
}

// ---------- Perps Arena ----------

function paintPerps(kind: PaintKind, ctx: Ctx, k: ReturnType<typeof kit>, s: PerpsTVState, live: boolean, W: number, H: number, now: number) {
  if (kind === 'desk') {
    header(ctx, k, W, 'PERPS ARENA', live, 'Jupiter Perps', 44);
    let top = 104;
    if (!s.trading) { k.text('Real trading is off on this server: browsing only', 44, 112, 22, NEON.gold, 600); top = 128; }
    const tw = (W - 80 - 32) / 3;
    (['SOL', 'ETH', 'BTC'] as const).forEach((asset, i) => {
      const m = s.markets.find((x) => x.asset === asset);
      priceTile(ctx, k, asset, m ?? null, 40 + i * (tw + 16), top, tw, 222, now);
    });
    deskAndTrades(ctx, k, s, now, 40, top + 238, W - 80, 548 - top - 238, 0, true);
    const items = s.markets.flatMap((m) => [
      { head: `${m.asset} LONG`, sub: `${m.longUtilizationPct.toFixed(1)}% used`, subColour: NEON.green, tail: `${m.longBorrowRatePct}%/h borrow` },
      { head: `${m.asset} SHORT`, sub: `${m.shortUtilizationPct.toFixed(1)}% used`, subColour: NEON.red, tail: `${m.shortBorrowRatePct}%/h borrow` },
    ]);
    if (s.jlp) items.push({ head: 'JLP POOL', sub: usd(s.jlp.aumUsd), subColour: NEON.gold, tail: `${s.jlp.aprPct.toFixed(1)}% APR` });
    marquee(ctx, k, 'JUPITER PERPS POOL', 'live · leverage is risky', items, 40, 566, W - 80, 118, now);
    return;
  }
  if (kind === 'pools') {
    header(ctx, k, W, 'LONG vs SHORT', live, 'Jupiter Perps', 40);
    k.text('How much of the pool each side is using, and what it costs to hold a position.', 44, 112, 20, NEON.dim, 600);
    if (!s.markets.length) return k.text('Market data unavailable right now', W / 2, H / 2, 30, NEON.dim, 500, 'center');
    s.markets.forEach((m, i) => {
      const y = 140 + i * 150;
      k.card(40, y, W - 80, 136);
      k.glow(NEON.orange, 14, () => k.text(m.asset, 72, y + 60, 46, NEON.ink, 900));
      k.text(price(m.price), 72, y + 104, 26, m.change24hPct >= 0 ? NEON.green : NEON.red, 800);
      for (const [label, used, rate, colour, ry] of [['LONGS', m.longUtilizationPct, m.longBorrowRatePct, NEON.green, y + 46], ['SHORTS', m.shortUtilizationPct, m.shortBorrowRatePct, NEON.red, y + 98]] as const) {
        k.text(label, 300, ry, 18, colour, 900);
        k.bar(used / 100, 400, ry - 16, 520, 18, colour);
        k.text(`${used.toFixed(1)}%`, 940, ry, 22, NEON.ink, 800);
        k.text(`${rate}%/h`, W - 64, ry, 20, NEON.dim, 700, 'right');
      }
    });
    if (s.jlp) k.text(`JLP pool ${usd(s.jlp.aumUsd)} · ${s.jlp.aprPct.toFixed(1)}% APR`, W / 2, H - 52, 22, NEON.gold, 800, 'center');
    const a = 0.55 + 0.45 * k.pulse(1400);
    ctx.save(); ctx.globalAlpha = a;
    k.text('▶  Walk up to a TV and press T to trade', W / 2, H - 18, 20, NEON.orange, 800, 'center');
    ctx.restore();
    return;
  }
  if (kind === 'guide') {
    guide(ctx, k, W, H, live, s.trading, 'TRADE PERPS IN A MINUTE', [
      ['Sign in', 'Click this screen, enter your email, type the code (Privy)'],
      ['Fund', 'Send SOL to your game wallet, then “Get USDC” in one tap'],
      ['Pick', 'SOL, ETH or BTC; long or short; from 10 USDC'],
      ['Confirm', 'See entry and liquidation price before you confirm'],
    ], 'Leverage cuts both ways: a small move can liquidate you. 18+.');
    return;
  }
  if (kind === 'ticker') {
    k.glow(NEON.orange, 16, () => k.text('TOP TRADERS', 36, 70, 42, k.brand(36, 330), 900));
    k.text('SOL perps · this week · by P&L', 36, 102, 17, NEON.dim, 600);
    if (!s.topTraders.length) return k.text('Leaderboard unavailable', W / 2, H / 2, 26, NEON.dim, 500, 'center');
    const medal = [NEON.gold, '#d8dcef', '#e59a5b'];
    s.topTraders.slice(0, 7).forEach((t, i) => {
      const y = 124 + i * 106;
      k.card(24, y, W - 48, 94, i === 0 ? NEON.gold + 'aa' : NEON.edge, i === 0 ? 'rgba(255,209,102,0.07)' : NEON.card);
      ctx.fillStyle = medal[i] ?? 'rgba(255,255,255,0.12)'; ctx.beginPath(); ctx.arc(64, y + 47, 22, 0, Math.PI * 2); ctx.fill();
      k.text(String(i + 1), 64, y + 56, 22, i < 3 ? NEON.bg0 : NEON.ink, 900, 'center');
      k.text(t.trader, 104, y + 42, 24, NEON.ink, 800);
      k.text(`vol ${usd(t.volumeUsd)}`, 104, y + 74, 16, NEON.dim, 600);
      k.text(`${t.pnlUsd >= 0 ? '+' : ''}${usd(t.pnlUsd)}`, W - 48, y + 58, 30, t.pnlUsd >= 0 ? NEON.green : NEON.red, 900, 'right');
    });
    return;
  }
  // activity: the SOL price, big and live, then the arena's own trades.
  const sol = s.markets.find((m) => m.asset === 'SOL');
  k.glow(NEON.orange, 16, () => k.text('SOL-PERP', 36, 70, 40, NEON.orange, 900));
  ctx.fillStyle = live ? NEON.green : NEON.faint; k.dot(W - 44, 56, 8, live ? NEON.green : NEON.faint, live);
  if (sol) {
    k.card(24, 96, W - 48, 180, (sol.change24hPct >= 0 ? NEON.green : NEON.red) + 'aa');
    k.glow(sol.change24hPct >= 0 ? NEON.green : NEON.red, 22, () => k.text(price(sol.price), 48, 186, 72, NEON.ink, 900));
    k.text(`${pct(sol.change24hPct)} 24h`, 48, 232, 26, sol.change24hPct >= 0 ? NEON.green : NEON.red, 800);
    k.text(`vol ${usd(sol.volume24hUsd)}`, W - 48, 232, 20, NEON.dim, 700, 'right');
  }
  k.text('TRADES IN THE ARENA', 36, 316, 17, NEON.dim, 800);
  if (!s.events.length) {
    k.card(24, 336, W - 48, 150);
    k.text('No trades yet', W / 2, 402, 30, NEON.ink, 800, 'center');
    k.text('The first one shows up here for the whole arena', W / 2, 442, 18, NEON.dim, 600, 'center');
    return;
  }
  s.events.slice(0, 4).forEach((e, i) => {
    const ry = 336 + i * 132, fresh = now - e.at < 8000;
    k.card(24, ry, W - 48, 118, fresh ? NEON.green : NEON.edge, fresh ? 'rgba(61,255,168,0.12)' : NEON.card);
    const name = () => k.fit(e.name.slice(0, 20), 48, ry + 46, 28, W - 250, fresh ? NEON.green : NEON.ink, 800);
    if (fresh) k.glow(NEON.green, 16, name); else name();
    k.text(agoText(e.at, now), W - 48, ry + 46, 18, NEON.dim, 600, 'right');
    k.fit(e.line, 48, ry + 88, 22, W - 96, /short/.test(e.line) ? NEON.red : NEON.green, 700);
  });
}

/** One asset: price, 24h change and where the price sits in today's range. */
function priceTile(ctx: Ctx, k: ReturnType<typeof kit>, asset: string, m: PerpsTVState['markets'][number] | null, x: number, y: number, w: number, h: number, now: number) {
  const up = (m?.change24hPct ?? 0) >= 0, colour = up ? NEON.green : NEON.red;
  k.card(x, y, w, h, colour + '99', up ? 'rgba(61,255,168,0.05)' : 'rgba(255,90,118,0.05)');
  k.glow(NEON.orange, 14, () => k.text(asset, x + 24, y + 52, 34, NEON.ink, 900));
  k.text('PERP', x + 24 + k.width(asset, 34, 900) + 10, y + 52, 16, NEON.dim, 800);
  if (!m) { k.text('—', x + w / 2, y + h / 2 + 20, 40, NEON.faint, 700, 'center'); return; }
  k.text(pct(m.change24hPct), x + w - 24, y + 52, 22, colour, 900, 'right');
  k.glow(colour, 18, () => k.fit(price(m.price), x + 24, y + 128, 58, w - 48, NEON.ink, 900));
  // Today's range, with a live marker at the price.
  const lo = m.low24h || m.price, hi = m.high24h || m.price, f = hi > lo ? (m.price - lo) / (hi - lo) : 0.5;
  const bx = x + 24, bw = w - 48, by = y + 160;
  k.bar(1, bx, by, bw, 8, 'rgba(255,255,255,0.08)');
  k.bar(f, bx, by, bw, 8, k.linear(bx, 0, bx + bw, 0, [[0, NEON.red], [1, NEON.green]], colour));
  ctx.fillStyle = NEON.ink; k.dot(bx + bw * Math.max(0, Math.min(1, f)), by + 4, 7, NEON.ink);
  k.text(price(lo), bx, by + 34, 15, NEON.dim, 700);
  k.text('24h range', bx + bw / 2, by + 34, 14, NEON.faint, 700, 'center');
  k.text(price(hi), bx + bw, by + 34, 15, NEON.dim, 700, 'right');
  void now;
}

// ---------- shared screens ----------

function guide(ctx: Ctx, k: ReturnType<typeof kit>, W: number, H: number, live: boolean, trading: boolean, title: string, steps: [string, string][], risk: string) {
  header(ctx, k, W, title, live, 'Jupiter', 42);
  k.text('No exchange account needed: your game wallet is your login', 44, 116, 22, NEON.dim, 600);
  steps.forEach(([name, body], i) => {
    const x = 40 + (i % 2) * 610, y = 144 + Math.floor(i / 2) * 176;
    k.card(x, y, 590, 160);
    k.glow(BRAND[1], 18, () => k.text(String(i + 1), x + 56, y + 104, 84, k.brand(x + 20, x + 100), 900, 'center'));
    k.text(name.toUpperCase(), x + 116, y + 58, 30, NEON.ink, 900);
    k.wrap(body, x + 116, y + 94, 450, 22, 2, NEON.dim, 500);
  });
  const ry = 504;
  k.card(40, ry, W - 80, 118, BRAND[2] + 'bb', 'rgba(255,61,154,0.08)');
  k.glow(BRAND[2], 14, () => k.text('BRING A FRIEND', 72, ry + 50, 32, BRAND[2], 900));
  k.text('Earn a share of their desk fees, sent to your game wallet with each trade.', 72, ry + 88, 22, NEON.ink, 600);
  k.text('Desk → Referral tab for your code', W - 72, ry + 50, 18, NEON.dim, 700, 'right');
  k.text(trading ? risk : 'Real trading is off on this server: browsing only', W / 2, H - 30, 22, NEON.gold, 700, 'center');
  void ctx;
}

const SCREEN_TITLES: Record<Hall, Record<PaintKind, string>> = {
  predict: { desk: 'MAIN SCREEN', tv1: 'TV 1', tv2: 'TV 2', tv3: 'TV 3', tv4: 'TV 4', pools: 'LEADERBOARD', guide: 'STARTER SCREEN', ticker: 'BTC ROUND PANEL', activity: 'ACTIVITY PANEL' },
  perps: { desk: 'MAIN SCREEN', tv1: 'TV 1', tv2: 'TV 2', tv3: 'TV 3', tv4: 'TV 4', pools: 'POOL SCREEN', guide: 'STARTER SCREEN', ticker: 'LEADERBOARD PANEL', activity: 'SOL PANEL' },
};

/** One player's screen: who has it and what they are doing, from server data only. */
export function paintInUse(ctx: Ctx, hall: Hall, kind: PaintKind, use: { private?: boolean; name?: string; line?: string; detail?: string }, W: number, H: number, now: number) {
  const k = kit(ctx, now), mid = W / 2;
  backdrop(ctx, W, H, now, k);
  k.text(SCREEN_TITLES[hall][kind], 40, 70, 28, NEON.dim, 800);
  ctx.fillStyle = NEON.green; k.dot(W - 150, 60, 9, NEON.green);
  k.text('IN USE', W - 40, 70, 26, NEON.green, 900, 'right');
  if (use.private) {
    k.fit('Private session', mid, H / 2, 56, W - 80, NEON.ink, 800, 'center');
  } else {
    k.glow(BRAND[0], 22, () => k.fit(use.name ?? 'A player', mid, H * 0.38, W > 800 ? 96 : 72, W - 80, BRAND[0], 900, 'center'));
    k.fit(use.line ?? 'is at the trading desk', mid, H * 0.53, 44, W - 80, NEON.ink, 600, 'center');
    if (use.detail) k.fit(use.detail, mid, H * 0.66, 30, W - 80, NEON.gold, 600, 'center');
  }
  k.fit('One player per TV. Four TVs in this hall.', mid, H - 40, 24, W - 80, NEON.dim, 600, 'center');
}
