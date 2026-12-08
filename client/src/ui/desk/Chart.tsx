import { useEffect, useMemo, useRef, useState } from 'react';

export interface ChartPoint { t: number; p: number }

const H = 190, BASE = { l: 4, r: 52, t: 10, b: 20 };

/** "14:05", or "Mon 14:05" once the chart spans more than a day. */
function clock(t: number, long: boolean) {
  const d = new Date(t);
  const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  return long ? `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${hm}` : hm;
}

/**
 * A small line chart with no dependencies: a filled line, three price guides, an optional reference line
 * (a round's opening price), and a crosshair that follows the pointer or a finger.
 */
export function Chart({ points, format, ref: refLine, floor, ceil, tone, label, days }: {
  points: ChartPoint[];
  format: (v: number) => string;
  ref?: { value: number; label: string };
  /** Keep the vertical scale at least this wide, e.g. 0..1 for a chance. */
  floor?: number; ceil?: number;
  tone?: 'up' | 'down' | 'flat';
  label: string;
  /** One point a day: write dates, without times. */
  days?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(240, Math.round(el.clientWidth))));
    ro.observe(el);
    setW(Math.max(240, Math.round(el.clientWidth)));
    return () => ro.disconnect();
  }, []);

  const g = useMemo(() => {
    if (points.length < 2) return null;
    // Room on the right for the longest price label.
    const widest = Math.max(...[Math.min(...points.map((x) => x.p)), Math.max(...points.map((x) => x.p))].map((v) => format(v).length));
    const PAD = { ...BASE, r: Math.max(BASE.r, widest * 7 + 14) };
    let lo = Math.min(...points.map((x) => x.p)), hi = Math.max(...points.map((x) => x.p));
    if (refLine) { lo = Math.min(lo, refLine.value); hi = Math.max(hi, refLine.value); }
    if (floor !== undefined) lo = Math.min(lo, floor);
    if (ceil !== undefined) hi = Math.max(hi, ceil);
    if (hi - lo < 1e-9) { hi += 0.5; lo -= 0.5; }
    const pad = (hi - lo) * 0.08;
    lo -= pad; hi += pad;
    if (floor === 0) lo = Math.max(0, lo);
    if (ceil === 1) hi = Math.min(1, hi);
    const t0 = points[0].t, t1 = points[points.length - 1].t;
    const iw = w - PAD.l - PAD.r, ih = H - PAD.t - PAD.b;
    const x = (t: number) => PAD.l + ((t - t0) / Math.max(1, t1 - t0)) * iw;
    const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * ih;
    const line = points.map((q, i) => `${i ? 'L' : 'M'}${x(q.t).toFixed(1)},${y(q.p).toFixed(1)}`).join('');
    const area = `${line}L${x(t1).toFixed(1)},${H - PAD.b}L${x(t0).toFixed(1)},${H - PAD.b}Z`;
    return { lo, hi, t0, t1, x, y, line, area, iw, PAD };
  }, [points, w, refLine, floor, ceil, format]);

  const cls = tone ?? (points.length > 1 ? (points[points.length - 1].p >= points[0].p ? 'up' : 'down') : 'flat');
  if (!g) return <div className="chart chart-empty" role="img" aria-label={label}>Not enough price history yet.</div>;

  const { PAD } = g;
  const last = points[points.length - 1];
  const shown = hover !== null ? points[hover] : last;
  const long = g.t1 - g.t0 > 36 * 3_600_000;
  const at = (t: number, full: boolean) => (days ? new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' }) : clock(t, full));
  const guides = [0.15, 0.5, 0.85].map((f) => g.lo + (g.hi - g.lo) * f);
  const move = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    const t = g.t0 + ((clientX - r.left - PAD.l) / g.iw) * (g.t1 - g.t0);
    let best = 0, d = Infinity;
    points.forEach((q, i) => { const dd = Math.abs(q.t - t); if (dd < d) { d = dd; best = i; } });
    setHover(best);
  };
  return (
    <div className={'chart ' + cls} ref={box}>
      <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} role="img" aria-label={label}
        onPointerMove={(e) => move(e.clientX)} onPointerDown={(e) => move(e.clientX)} onPointerLeave={() => setHover(null)} style={{ touchAction: 'pan-y' }}>
        <defs>
          <linearGradient id={'chart-fill-' + cls} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.28" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        {guides.map((v) => (
          <g key={v}>
            <line className="chart-grid" x1={PAD.l} x2={w - PAD.r} y1={g.y(v)} y2={g.y(v)} />
            <text className="chart-axis" x={w - PAD.r + 6} y={g.y(v) + 4}>{format(v)}</text>
          </g>
        ))}
        {refLine && g.y(refLine.value) > PAD.t && (
          <g>
            <line className="chart-ref" x1={PAD.l} x2={w - PAD.r} y1={g.y(refLine.value)} y2={g.y(refLine.value)} />
            <text className="chart-reflabel" x={PAD.l + 4} y={g.y(refLine.value) - 5}>{refLine.label}</text>
          </g>
        )}
        <path d={g.area} fill={`url(#chart-fill-${cls})`} />
        <path d={g.line} className="chart-line" />
        <text className="chart-axis" x={PAD.l} y={H - 5}>{at(g.t0, long)}</text>
        <text className="chart-axis" x={w - PAD.r} y={H - 5} textAnchor="end">{at(g.t1, long)}</text>
        <circle className="chart-dot" cx={g.x(shown.t)} cy={g.y(shown.p)} r="4" />
        {hover !== null && <line className="chart-cross" x1={g.x(shown.t)} x2={g.x(shown.t)} y1={PAD.t} y2={H - PAD.b} />}
      </svg>
      {hover !== null && (
        <div className="chart-readout" aria-live="off">
          <b>{format(shown.p)}</b>
          <small>{at(shown.t, true)}</small>
        </div>
      )}
    </div>
  );
}
