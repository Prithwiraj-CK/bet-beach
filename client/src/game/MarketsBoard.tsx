import { openMarkets } from '../ui/MarketsButton';
import { inPmAmmHall } from '@afterlife/shared';
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { screenTexture } from './screenTexture';
import type { Group } from 'three';
import { MARKETS_BOARD, nextDeadline, phaseLabel, timeLeft, useMarkets, type MarketView } from '../net/markets';
import { useUI } from './store';
import { local } from './state';

const W = 1024, H = 576;
const C = { bg: '#092d29', panel: '#0e3b35', gold: '#c9ad73', cream: '#e9dfc9', muted: '#9fb7ae', yes: '#67d39a', no: '#f08479' };

function fit(g: CanvasRenderingContext2D, text: string, max: number) {
  if (g.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 4 && g.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}

/** Paints the live odds: the three busiest open questions, with their YES chance and countdown. */
export function paintMarketsBoard(g: CanvasRenderingContext2D, markets: MarketView[], now: number) {
  g.fillStyle = C.bg; g.fillRect(0, 0, W, H);
  g.strokeStyle = C.gold; g.lineWidth = 4; g.strokeRect(10, 10, W - 20, H - 20);
  g.textBaseline = 'middle';
  g.fillStyle = C.gold; g.font = '600 40px Georgia, serif'; g.textAlign = 'left';
  g.fillText('pm-AMM Hall · Live markets', 36, 52);
  g.fillStyle = C.muted; g.font = '24px system-ui, sans-serif'; g.textAlign = 'right';
  g.fillText('press G', W - 36, 54);
  const live = markets.filter((m) => m.phase !== 'closed')
    .sort((a, b) => (a.phase === 'trading' ? 0 : 1) - (b.phase === 'trading' ? 0 : 1) || b.stakes.pot - a.stakes.pot)
    .slice(0, 3);
  if (!live.length) {
    g.textAlign = 'center'; g.fillStyle = C.cream; g.font = '600 38px system-ui, sans-serif';
    g.fillText('No live questions yet', W / 2, H / 2 - 24);
    g.fillStyle = C.muted; g.font = '28px system-ui, sans-serif';
    g.fillText('Press G to create a YES/NO question', W / 2, H / 2 + 26);
  }
  live.forEach((m, i) => {
    const y = 100 + i * 140;
    g.fillStyle = C.panel; g.fillRect(28, y, W - 56, 126);
    g.textAlign = 'left'; g.fillStyle = C.cream; g.font = '600 32px system-ui, sans-serif';
    g.fillText(fit(g, (m.kind === 'price' ? '📈 ' : '') + m.question, W - 120), 48, y + 32);
    // YES chance bar.
    const bx = 48, bw = W - 96, by = y + 62, bh = 18, p = Math.max(0.02, Math.min(0.98, m.chanceYes / 100));
    g.fillStyle = C.no; g.fillRect(bx, by, bw, bh);
    g.fillStyle = C.yes; g.fillRect(bx, by, bw * p, bh);
    g.font = '700 26px system-ui, sans-serif';
    g.fillStyle = C.yes; g.fillText(`YES ${m.chanceYes.toFixed(0)}%`, 48, y + 104);
    g.textAlign = 'right'; g.fillStyle = C.no; g.fillText(`NO ${(100 - m.chanceYes).toFixed(0)}%`, W - 48, y + 104);
    g.textAlign = 'center'; g.fillStyle = C.muted; g.font = '22px system-ui, sans-serif';
    const d = nextDeadline(m);
    g.fillText(`${phaseLabel(m)}${d ? ' · ' + timeLeft(d, now) : ''} · pot ${m.stakes.pot.toFixed(0)} USDC`, W / 2, y + 104);
  });
  g.textAlign = 'center'; g.fillStyle = C.muted; g.font = '20px system-ui, sans-serif';
  g.fillText(useMarkets.getState().marketStatus?.sharedWallet?'Solana mainnet · USDC · shared Privy wallet':'Solana devnet · test money · pm-AMM', W / 2, H - 30);
}

/** Wall-mounted interior market screen. */
export function MarketsBoard() {
  const gl = useThree(s => s.gl);
  const group = useRef<Group>(null);
  const last = useRef(-Infinity);
  const res = useMemo(() => screenTexture(W, H, 1.25, gl.capabilities.getMaxAnisotropy()), [gl]);
  useEffect(() => () => res.texture.dispose(), [res]);
  useFrame(() => {
    const s = useMarkets.getState();
    const ui = useUI.getState();
    const show = ui.zone === 'sol-resort' && !s.offline && s.updatedAt > 0;
    if (ui.showMarkets && (ui.zone !== 'sol-resort' || !inPmAmmHall(local.rx, local.rz))) {
      ui.set({ showMarkets: false, marketFocus: null });
    }
    if (group.current) group.current.visible = show;
    if (!show) return;
    const dx = local.rx - MARKETS_BOARD.x, dz = local.rz - MARKETS_BOARD.z;
    const now = performance.now();
    if (dx * dx + dz * dz > 45 * 45 || now - last.current < 1000 || document.hidden) return;
    last.current = now;
    paintMarketsBoard(res.ctx, s.markets, Date.now());
    res.texture.needsUpdate = true;
  });
  const { x, y, z, ry, width, height } = MARKETS_BOARD;
  return (
    <group ref={group} name="markets-board" position={[x, 0, z]} rotation-y={ry} visible={false}>
      <mesh position={[0, y, -0.06]} castShadow>
        <boxGeometry args={[width + 0.14, height + 0.14, 0.08]} />
        <meshStandardMaterial color="#2a1f14" roughness={0.6} />
      </mesh>
      <mesh position={[0, y, -0.015]} onClick={(e) => { if(e.delta > 6) return; e.stopPropagation(); openMarkets(); }}>
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial map={res.texture} toneMapped={false} />
      </mesh>
    </group>
  );
}
