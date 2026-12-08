import type { WinEvent } from '../net/arenaMarkets';

/** What a win says when shared: "I called SOL ↑ and won 11.98 test USDC". */
export function shareLine(win: WinEvent): string {
  const call = win.house && win.side ? `SOL ${win.side === 'yes' ? '↑' : '↓'}` : win.side ? win.side.toUpperCase() : 'it';
  return win.usdc > 0 ? `I called ${call} and won ${win.usdc.toFixed(2)} test USDC in Call It Arena` : `I called ${call} right in Call It Arena`;
}

/** The link a share carries: its preview names the round, and it opens the arena on the round running now. */
export const shareLink = (win: WinEvent) => `${location.origin}/demo-markets/share/${encodeURIComponent(win.marketId)}`;

/** A 1200×630 card (the size chat apps and X preview) drawn on a canvas, so nothing leaves the browser until the player shares it. */
export async function shareCard(win: WinEvent): Promise<Blob | null> {
  const c = document.createElement('canvas');
  c.width = 1200; c.height = 630;
  const g = c.getContext('2d');
  if (!g) return null;
  const bg = g.createLinearGradient(0, 0, 1200, 630);
  bg.addColorStop(0, '#061412'); bg.addColorStop(1, '#0f3b2e');
  g.fillStyle = bg; g.fillRect(0, 0, 1200, 630);
  g.strokeStyle = 'rgba(245,207,107,.5)'; g.lineWidth = 6; g.strokeRect(24, 24, 1152, 582);
  const up = win.side === 'yes';
  // A big arrow for the call.
  g.fillStyle = up ? '#67d39a' : '#f08479';
  g.font = '800 260px system-ui, -apple-system, "Segoe UI", sans-serif';
  g.textBaseline = 'middle';
  if (win.side) g.fillText(win.house ? (up ? '▲' : '▼') : win.side.toUpperCase(), 820, 300);
  g.fillStyle = '#f5cf6b';
  g.font = '800 88px system-ui, -apple-system, "Segoe UI", sans-serif';
  g.fillText('I CALLED IT', 70, 150);
  g.fillStyle = '#8ff0bd';
  g.font = '700 64px system-ui, -apple-system, "Segoe UI", sans-serif';
  g.fillText(win.usdc > 0 ? `+${win.usdc.toFixed(2)} test USDC` : '+1 point', 70, 260);
  g.fillStyle = '#e9f2ee';
  g.font = '500 34px system-ui, -apple-system, "Segoe UI", sans-serif';
  const q = win.question.length > 60 ? win.question.slice(0, 57) + '…' : win.question;
  g.fillText(q, 70, 350);
  g.fillStyle = '#93aca5';
  g.font = '500 30px system-ui, -apple-system, "Segoe UI", sans-serif';
  g.fillText(`${win.who} · Call It Arena · Bet Beach`, 70, 470);
  g.fillText('Priced on PREDICT pm-AMM · Solana devnet', 70, 515);
  g.fillStyle = '#f5cf6b';
  g.font = '700 30px system-ui, -apple-system, "Segoe UI", sans-serif';
  g.fillText(location.host + ' · next round every few minutes', 70, 565);
  return new Promise((done) => c.toBlob((b) => done(b), 'image/png'));
}

/** Shares the card with the phone's share sheet when it can take a picture, else copies the words and link. */
export async function shareWin(win: WinEvent): Promise<'shared' | 'copied' | 'cancelled'> {
  const text = shareLine(win), url = shareLink(win);
  const blob = await shareCard(win).catch(() => null);
  const file = blob ? new File([blob], 'i-called-it.png', { type: 'image/png' }) : null;
  try {
    if (file && navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], text: `${text} → ${url}` }); return 'shared'; }
    if (navigator.share && matchMedia('(pointer: coarse)').matches) { await navigator.share({ text, url }); return 'shared'; }
  } catch (e) {
    if ((e as Error).name === 'AbortError') return 'cancelled';
  }
  await navigator.clipboard?.writeText(`${text} → ${url}`).catch(() => {});
  return 'copied';
}

export const xIntent = (win: WinEvent) => `https://x.com/intent/post?text=${encodeURIComponent(shareLine(win))}&url=${encodeURIComponent(shareLink(win))}`;

export async function saveCard(win: WinEvent) {
  const blob = await shareCard(win);
  if (!blob) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'i-called-it.png';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
