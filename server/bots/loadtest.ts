/**
 * Load test: N bots fill one instance and wander, chat and emote at the game's tick rate.
 * Reports server tick time, prediction corrections and snapshot rate.
 *   npm run bots -w server -- --bots 20 --seconds 60
 */
import { Op, TICK_RATE } from '@afterlife/shared';
import { nextLoadTick } from './load-clock';
import { Bot, client, percentile, sleep } from './bot';

const arg = (name: string, fallback: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : fallback;
};
const N = arg('bots', 20);
const SECONDS = arg('seconds', 60);
const maxCorrectionCm = arg('max-correction-cm', Infinity);
if (!(maxCorrectionCm >= 0)) throw new Error('max-correction-cm must be non-negative');

// Isolate QA runs that share a database with another development server.
const prefix = process.env.AFTERLIFE_LOAD_PREFIX || 'load_';
const bots: Bot[] = [];
for (let i = 0; i < N; i++) bots.push(new Bot(`${prefix}${String(i).padStart(2, '0')}`));
await Promise.all(bots.map((b) => b.connect()));
await bots[0].join();
await Promise.all(bots.slice(1).map((b) => b.join(bots[0].matchId)));
console.log(`${N} bots joined ${bots[0].matchId}`);

const plans = bots.map(() => ({ dx: 0, dz: 0, until: 0, run: false }));
const started = Date.now();
const snapsAtStart = bots.map((b) => b.snapshots);
let tick = 0, deadline = started, skippedIntervals = 0, maximumLateness = 0;
while (Date.now() - started < SECONDS * 1000) {
  const now = Date.now();
  bots.forEach((b, i) => {
    const plan = plans[i];
    if (now > plan.until) {
      const idle = Math.random() < 0.25;
      const a = Math.random() * Math.PI * 2;
      plan.dx = idle ? 0 : Math.cos(a);
      plan.dz = idle ? 0 : Math.sin(a);
      plan.run = Math.random() < 0.3;
      plan.until = now + 1500 + Math.random() * 2500;
      if (idle && Math.random() < 0.5) b.send(Op.Emote, { emote: ['wave', 'dance', 'clap'][Math.floor(Math.random() * 3)] });
    }
    // Keep bots near the plaza so everyone is in chat/voice range of many others.
    if (Math.hypot(b.pos.x - 28, b.pos.z + 20) > 25) {
      const d = Math.hypot(28 - b.pos.x, -20 - b.pos.z);
      plan.dx = (28 - b.pos.x) / d;
      plan.dz = (-20 - b.pos.z) / d;
    }
    // Like the browser, keep sending zero input while the player decelerates.
    if (plan.dx || plan.dz || b.pos.vx || b.pos.vz) b.move(plan.dx, plan.dz, plan.run);
    if (tick % (TICK_RATE * 5) === i) b.send(Op.Chat, { text: `bot ${i} says hi at ${tick}` });
  });
  tick++;
  const next = nextLoadTick(deadline, Date.now(), 1000 / TICK_RATE);
  deadline = next.deadline;
  skippedIntervals += next.skipped;
  maximumLateness = Math.max(maximumLateness, next.late);
  await sleep(Math.max(0, deadline - Date.now()));
}

const elapsed = (Date.now() - started) / 1000;
const stats = (await client.rpc(bots[0].session, 'match_stats', { matchId: bots[0].matchId })).payload as any;
const corrections = bots.flatMap((b) => b.corrections);
const rates = bots.map((b, i) => (b.snapshots - snapsAtStart[i]) / elapsed);

console.log('\n— results —');
console.log(`input clock:               max ${maximumLateness} ms late; ${skippedIntervals} skipped intervals (no catch-up flood)`);
console.log(`players in instance:        ${stats.players}`);
console.log(`server tick (last 10 s):    avg ${stats.stats?.avgMs} ms (messages ${stats.stats?.msgMs}, sim ${stats.stats?.simMs}, send ${stats.stats?.sendMs}), max ${stats.stats?.maxMs} ms (budget ${1000 / TICK_RATE} ms)`);
console.log(`snapshots / s per client:   min ${Math.min(...rates).toFixed(1)}, avg ${(rates.reduce((a, b) => a + b, 0) / rates.length).toFixed(1)}`);
console.log(`prediction correction:      p50 ${(percentile(corrections, 50) * 100).toFixed(1)} cm, p95 ${(percentile(corrections, 95) * 100).toFixed(1)} cm, max ${(percentile(corrections, 100) * 100).toFixed(1)} cm  (${corrections.length} samples)`);

await Promise.all(bots.map((b) => b.close()));
if (!corrections.length) console.error('No prediction samples were received.');
process.exit(!corrections.length || percentile(corrections, 100) * 100 > maxCorrectionCm ? 1 : 0);
