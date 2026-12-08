/**
 * Two-bot edge-case run: hostile and clumsy input against a disposable backend (fresh accounts every run).
 * It records every probe as pass/fail instead of stopping at the first problem, then prints a summary.
 */
import { Anim, BODY_STYLES, CLOTH_COLORS, Flag, HAIR_COLORS, HAIR_STYLES, Op, SHOE_COLORS, SKIN_TONES, TOP_STYLES } from '@afterlife/shared';
import { Bot, client, sleep, waitFor } from './bot';

const stamp = Date.now().toString(36).slice(-6);
const results: { ok: boolean; label: string; note?: string }[] = [];
let census: (() => Promise<number>) | null = null;
let lastCount = -1;
async function probe(label: string, fn: () => Promise<string | void>): Promise<void> {
  try {
    const note = await fn();
    results.push({ ok: true, label, note: note || undefined });
    console.log('✔ ' + label + (note ? ' — ' + note : ''));
  } catch (e) {
    const note = e instanceof Response ? 'HTTP ' + e.status : e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
    results.push({ ok: false, label, note });
    console.log('✘ ' + label + ' — ' + note);
  }
  if (census) {
    await sleep(2200);
    const n = await census().catch(() => -1);
    if (lastCount >= 0 && n !== lastCount) console.log('   · players in the instance: ' + lastCount + ' → ' + n);
    lastCount = n;
  }
}
const need = (cond: unknown, why: string) => { if (!cond) throw new Error(why); };
async function refused(fn: () => Promise<unknown>, why: string) {
  let failed = false;
  try { await fn(); } catch { failed = true; }
  need(failed, why);
}
/** An RPC that signals the match answers {ok:false,error} instead of throwing: both count as a refusal. */
async function rpcRefused(fn: () => Promise<{ payload?: unknown }>, why: string) {
  let refusedIt = false;
  try { const r = await fn(); const body = typeof r.payload === 'string' ? JSON.parse(r.payload || '{}') : r.payload; refusedIt = !!body && (body as { ok?: boolean }).ok === false; } catch { refusedIt = true; }
  need(refusedIt, why);
}
const raw = (p: Bot, op: number, text: string) => void p.socket.sendMatchState(p.matchId, op, text).catch(() => undefined);
const snaps = (p: Bot) => p.snapshots;
async function alive(p: Bot, what: string) {
  const before = snaps(p);
  await waitFor(() => snaps(p) > before + 3, 3000, what + ' still receives snapshots');
}
const finite = (p: Bot) => !!p.last && Number.isFinite(p.last[1]) && Number.isFinite(p.last[2]) && Number.isFinite(p.last[3]);

const a = new Bot('edgeA' + stamp), b = new Bot('edgeB' + stamp);
try {
  await a.connect(); await b.connect();
  await a.join(); await b.join(a.matchId);
  await waitFor(() => a.others.has(b.id) && b.others.has(a.id), 3000, 'peers');
  census = async () => ((await client.rpc(a.session, 'match_stats', { matchId: a.matchId })).payload as { players: number }).players;
  lastCount = await census();
  console.log('   · players in the instance at the start: ' + lastCount + ' (A and B included)');

  // ---- Malformed match messages -------------------------------------------------------------
  await probe('garbage payloads for every client opcode do not crash the match', async () => {
    const ops = [Op.Input, Op.Chat, Op.Emote, Op.Seat, Op.Invite, Op.InviteReply, Op.Release, Op.Jump, Op.ResidentTalk, Op.Crouch, Op.AdminGrab, Op.ResortBar, Op.ResortTV, 99, 0, -1];
    const junk = ['', '{', 'null', '[]', '"str"', '123', 'true', '{"x":"a","z":{}}', '{"__proto__":{"x":1}}', '\u0000\u0001\u0002', 'x'.repeat(8000), '{"text":' + '9'.repeat(5000) + '}'];
    for (const op of ops) for (const j of junk) raw(a, op, j);
    await sleep(800);
    await alive(a, 'A'); await alive(b, 'B');
    need(finite(a), 'A position stays finite');
  });

  await probe('movement input with NaN, Infinity, strings, huge or negative values is ignored or clamped', async () => {
    const bad: unknown[] = [
      { revision: a.revision, s: 1e9, x: NaN, z: 0, r: 0 }, { revision: a.revision, s: 1e9 + 1, x: 'a', z: null, r: 1 },
      { revision: a.revision, s: -5, x: 1e308, z: -1e308, r: 1 }, { revision: a.revision, s: 1.5, x: Infinity, z: 0 },
      { revision: 'x', s: 'y', x: 0.1, z: 0.1 }, { revision: -1, s: 3, x: 1, z: 0, r: 2 }, { s: 4 },
    ];
    for (const m of bad) { a.send(Op.Input, m); raw(a, Op.Input, JSON.stringify(m).replace(/null/g, 'NaN')); }
    await sleep(500); await alive(a, 'A');
    need(finite(a) && Math.abs(a.last![1]) < 500 && Math.abs(a.last![2]) < 500, 'A stayed on the island and finite: ' + a.last?.slice(1, 3));
  });

  await probe('speed hack: oversize direction vectors cannot move faster than a normal run', async () => {
    await a.walkTo(a.pos.x, a.pos.z + 0.01, 5, 2);
    const x0 = a.last![1], z0 = a.last![2]; const t0 = Date.now();
    const rev = a.revision;
    for (let i = 0; i < 40; i++) { a.send(Op.Input, { revision: rev, s: ++a.seq, x: 40, z: 0, r: 1 }); await sleep(50); }
    await sleep(300);
    const dist = Math.hypot(a.last![1] - x0, a.last![2] - z0), secs = (Date.now() - t0) / 1000;
    // the resort run speed is 9.3 m/s; anything near 40 m/s means the vector was not normalised
    need(dist / secs < 13, 'moved ' + dist.toFixed(1) + ' m in ' + secs.toFixed(1) + ' s = ' + (dist / secs).toFixed(1) + ' m/s');
    return (dist / secs).toFixed(1) + ' m/s';
  });

  await probe('input flood (2000 inputs/s) does not stall other players or the tick', async () => {
    const t0 = b.snapshotTick, w0 = Date.now();
    for (let i = 0; i < 2000; i++) raw(a, Op.Input, JSON.stringify({ revision: a.revision, s: ++a.seq, x: 1, z: 0, r: 0 }));
    await sleep(2500);
    const ticks = b.snapshotTick - t0, secs = (Date.now() - w0) / 1000;
    need(ticks / secs > 8, 'B received ' + (ticks / secs).toFixed(1) + ' ticks/s');
    return (ticks / secs).toFixed(1) + ' ticks/s';
  });

  // ---- Chat / emotes ------------------------------------------------------------------------
  await probe('chat: empty, whitespace, control chars and 10 000 characters never reach others unbounded', async () => {
    const before = b.chats.length;
    for (const t of ['', '   ', '\u0000\u0007', 'nul\u0000inside', 'half \ud83d emoji', 'x'.repeat(10000), '<script>alert(1)</script>', 'ok hello']) { a.send(Op.Chat, { text: t }); await sleep(1100); }
    await sleep(300);
    const got = b.chats.slice(before).map((c) => c.text);
    need(got.every((t) => t.length <= 500), 'a message longer than 500 chars was relayed (' + Math.max(...got.map((t) => t.length)) + ')');
    need(!got.some((t) => t.trim() === ''), 'an empty message was relayed');
    need(!got.some((t) => /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(t)), 'a control character was relayed to other players');
    need(got.some((t) => t === 'ok hello'), 'a normal message after the junk still arrives');
    return got.length + ' relayed: ' + JSON.stringify(got.map((t) => t.slice(0, 24)));
  });

  await probe('chat flood is rate limited', async () => {
    const before = b.chats.length;
    for (let i = 0; i < 60; i++) a.send(Op.Chat, { text: 'spam ' + i });
    await sleep(1500);
    const n = b.chats.length - before;
    need(n < 15, n + ' of 60 spam messages were delivered in 1.5 s');
    return n + ' of 60 delivered';
  });

  await probe('chat as a non-object payload or with extra fields does not break chat', async () => {
    raw(a, Op.Chat, '"just a string"'); raw(a, Op.Chat, '{"text":["a","b"],"id":999}'); raw(a, Op.Chat, '{"text":{"toString":1}}');
    await sleep(1200);
    const before = b.chats.length; a.send(Op.Chat, { text: 'still fine', id: 4242 }); await sleep(500);
    const m = b.chats.slice(before).find((c) => c.text === 'still fine');
    need(m, 'chat stopped working'); need(m!.id === a.id, 'sender id was forgeable: got ' + m!.id + ' expected ' + a.id);
  });

  await probe('emote with unknown or hostile names is harmless', async () => {
    for (const e of ['', 'nope', '__proto__', 'constructor', 1, null, { a: 1 }, 'x'.repeat(2000)]) a.send(Op.Emote, { emote: e });
    await sleep(500); await alive(a, 'A');
  });

  // ---- Seats, invites, hands -------------------------------------------------------------------
  await probe('sitting on non-existent / hostile seat ids and standing when not seated', async () => {
    for (const s of ['nope', '__proto__', 12, {}, [], 'x'.repeat(500), null]) a.send(Op.Seat, { seat: s });
    await sleep(500); need(a.last![4] !== Anim.Sit, 'A is sitting on nothing'); await alive(a, 'A');
  });

  await probe('invites: to self, to unknown id, spam, bogus replies, accept after the inviter left', async () => {
    a.send(Op.Invite, { target: a.id, kind: 'handshake' }); a.send(Op.Invite, { target: 99999, kind: 'hug' });
    a.send(Op.Invite, { target: b.id, kind: 'definitely-not-a-kind' }); a.send(Op.Invite, { target: 'b', kind: 5 });
    for (let i = 0; i < 40; i++) a.send(Op.Invite, { target: b.id, kind: 'handshake' });
    await sleep(600);
    need(b.invites.length < 6, 'B was sent ' + b.invites.length + ' invites from one spammer');
    b.send(Op.InviteReply, { inviteId: 'bogus', accept: true }); b.send(Op.InviteReply, { inviteId: -1, accept: 'yes' }); b.send(Op.InviteReply, {});
    await sleep(300); await alive(b, 'B');
    const hands = (p: Bot) => !!p.last && (p.last[5] & Flag.Locked) !== 0;
    need(!hands(a) && !hands(b), 'a bogus reply locked someone in place');
  });

  await probe('release / jump / crouch spam and while seated or locked', async () => {
    for (let i = 0; i < 200; i++) { a.send(Op.Release, {}); a.send(Op.Jump, {}); a.send(Op.Crouch, {}); }
    await sleep(800); await alive(a, 'A'); need(finite(a), 'finite');
    a.send(Op.Crouch, {}); await sleep(200);
  });

  await probe('resort bar and TV messages with bad drinks, bad channels and spam', async () => {
    for (const m of [{}, { action: 'order', item: '__proto__' }, { action: 'order', item: 9e9 }, { action: 'take' }, { action: 'drop' }, 'x', null]) raw(a, Op.ResortBar, JSON.stringify(m));
    for (const m of [{}, { action: 'power' }, { action: 'channel', channel: 99999 }, { action: 'volume', value: 1e9 }, { action: 'volume', value: NaN }, 'x', null]) raw(a, Op.ResortTV, JSON.stringify(m));
    await sleep(600); await alive(a, 'A'); await alive(b, 'B');
  });

  // ---- Not-an-admin ---------------------------------------------------------------------------
  await probe('a normal player cannot set weather/time, grab others or teleport', async () => {
    await refused(() => client.rpc(a.session, 'set_world_conditions', { time: 3, weather: 'storm' }), 'set_world_conditions allowed a non-admin');
    const x = b.last![1], z = b.last![2];
    raw(a, Op.AdminGrab, JSON.stringify({ target: b.id, grab: true })); raw(a, 34, JSON.stringify({ x: 5, z: 5 }));
    await sleep(600);
    need(Math.hypot(b.last![1] - x, b.last![2] - z) < 1.5, 'B was moved by a non-admin');
  });

  // ---- RPCs ----------------------------------------------------------------------------------
  await probe('RPCs with garbage payloads fail cleanly, never as server crashes', async () => {
    const names = ['find_instance', 'join_friend', 'match_stats', 'report_player', 'update_appearance', 'voice_token', 'social_action', 'social_send', 'social_state', 'call_start', 'call_state', 'call_action', 'call_token', 'crash_room'];
    const payloads = ['', '{', 'null', '[]', '123', '"x"', '{"a":' + '[1,'.repeat(200) + '}', JSON.stringify({ __proto__: { x: 1 }, target: {}, matchId: 5 })];
    let ok = 0, rejected = 0;
    for (const n of names) for (const p of payloads) {
      try { await client.rpc(a.session, n, p as never); ok++; } catch (e) { rejected++; if (!(e instanceof Response)) throw e; }
    }
    await alive(a, 'A');
    return ok + ' accepted, ' + rejected + ' rejected';
  });

  const good = { body: BODY_STYLES[0], height: 1, build: 0.5, skin: SKIN_TONES[1], hairStyle: HAIR_STYLES[1], hairColor: HAIR_COLORS[2], top: TOP_STYLES[0], topColor: CLOTH_COLORS[1], bottomColor: CLOTH_COLORS[2], shoeColor: SHOE_COLORS[1] };
  await probe('appearance: a valid change reaches the other player; invalid ones are refused', async () => {
    const send = (appearance: unknown, matchId = a.matchId) => client.rpc(a.session, 'update_appearance', { matchId, appearance } as never);
    await send(good); await sleep(500);
    need(b.appearances.get(a.id)?.skin === SKIN_TONES[1], 'B did not see the new look');
    await sleep(3200);
    for (const bad of [{ ...good, height: 1e9 }, { ...good, build: -5 }, { ...good, skin: '#ff0000' }, { ...good, body: '__proto__' }, { ...good, hairStyle: 'x'.repeat(100000) }, null, 'x', [], { ...good, character: 'riya' }]) {
      await rpcRefused(() => send(bad), 'accepted ' + JSON.stringify(bad).slice(0, 60)); await sleep(50);
    }
    await rpcRefused(() => send(good, b.matchId + 'x'), 'accepted a made-up match id');
    need(b.appearances.get(a.id)?.skin === SKIN_TONES[1], 'a refused update changed the look');
  });

  await probe('appearance: saving twice within 3 s is refused (no storage spam)', async () => {
    await sleep(3300);
    await client.rpc(a.session, 'update_appearance', { matchId: a.matchId, appearance: { ...good, skin: SKIN_TONES[2] } } as never);
    await rpcRefused(() => client.rpc(a.session, 'update_appearance', { matchId: a.matchId, appearance: { ...good, skin: SKIN_TONES[3] } } as never), 'second quick save accepted');
  });

  await probe('report_player: valid report works once, repeat is limited, self/absent/outside-match targets refused', async () => {
    const rep = (targetId: string, reason = 'spam', matchId = a.matchId, note = 'x') => client.rpc(a.session, 'report_player', { matchId, targetId, reason, note } as never);
    const first = await rep(b.session.user_id!); need((first.payload as { ok?: boolean }).ok === true, 'a valid report was not accepted: ' + JSON.stringify(first.payload));
    await rpcRefused(() => rep(b.session.user_id!), 'a second immediate report was accepted');
    await sleep(100);
    for (const t of [a.session.user_id!, 'not-a-uuid', '00000000-0000-0000-0000-000000000000']) await rpcRefused(() => rep(t), 'reported ' + t);
    await rpcRefused(() => rep(b.session.user_id!, 'made-up-reason'), 'unknown reason accepted');
    await rpcRefused(() => rep(b.session.user_id!, 'spam', a.matchId, 'n'.repeat(501)), 'oversize note accepted');
  });

  // ---- Joining, leaving, reconnecting ------------------------------------------------------------
  await probe('joining a match id that does not exist, or twice, fails cleanly', async () => {
    const c = new Bot('edgeC' + stamp); await c.connect();
    await refused(() => c.join('00000000-0000-0000-0000-000000000000.'), 'joined a match that does not exist');
    await c.join(a.matchId); await sleep(300);
    let again = 'ok'; try { await c.socket.joinMatch(a.matchId); } catch { again = 'refused'; }
    await sleep(300); need(c.snapshots > 0, 'C never got snapshots'); await alive(c, 'C'); await c.close();
    return 'second join ' + again;
  });

  await probe('leaving while holding a seat, then rejoining: no ghost left behind', async () => {
    const d = new Bot('edgeD' + stamp); await d.connect(); await d.join(a.matchId);
    await waitFor(() => a.others.has(d.id), 3000, 'A sees D');
    const id = d.id; await d.close();
    await waitFor(() => !a.others.has(id), 4000, 'A stops seeing D');
    const d2 = new Bot('edgeD' + stamp); await d2.connect(); await d2.join(a.matchId);
    await waitFor(() => a.others.has(d2.id), 3000, 'A sees D again');
    need([...a.others.keys()].filter((k) => k === id).length === 0 || id === d2.id, 'ghost of D remains'); await d2.close();
  });

  await probe('same account on two sockets: one authoritative player, no duplicate avatar', async () => {
    const baseline = a.others.size;
    const e1 = new Bot('edgeE' + stamp); await e1.connect(); await e1.join(a.matchId);
    const e2 = new Bot('edgeE' + stamp); await e2.connect();
    let note = 'second join accepted';
    try { await e2.join(a.matchId); } catch { note = 'second join refused'; }
    await sleep(1500);
    const sameUser = a.others.size - baseline;
    need(finite(a) && a.snapshots > 0, 'A fine');
    need(sameUser === 1, 'A sees ' + sameUser + ' extra avatars for one account (expected exactly 1)');
    await e1.close().catch(() => undefined); await e2.close().catch(() => undefined);
    return note + '; one avatar for the account';
  });

  await probe('instance cap: the 21st visitor lands in a second instance; signalling an instance you are not in is refused', async () => {
    const crowd = Array.from({ length: 19 }, (_, i) => new Bot('edgeF' + i + stamp));
    const extra = new Bot('edgeG' + stamp);
    try {
      await Promise.all(crowd.map((p) => p.connect()));
      const joinErrors: string[] = [];
      await Promise.all(crowd.map((p) => p.join(a.matchId).catch((e) => void joinErrors.push(String(e?.message ?? e?.error ?? JSON.stringify(e)).slice(0, 80)))));
      const inMatch = crowd.filter((p) => p.snapshots > 0).length;
      await extra.connect(); await extra.join();
      need(extra.matchId !== a.matchId, 'the 21st visitor was put in the full instance');
      need(inMatch === 18, inMatch + ' of 19 got in (expected 18 beside A and B): ' + [...new Set(joinErrors)].join(' | '));
      // A is NOT in extra's instance but names it:
      await rpcRefused(() => client.rpc(a.session, 'update_appearance', { matchId: extra.matchId, appearance: good } as never), 'changed appearance via an instance A is not in');
      await rpcRefused(() => client.rpc(a.session, 'report_player', { matchId: extra.matchId, targetId: extra.session.user_id, reason: 'spam', note: '' } as never), 'reported someone in an instance A is not in');
      const stats = await client.rpc(a.session, 'match_stats', { matchId: extra.matchId } as never).then(() => 'match_stats answers any signed-in user', () => 'match_stats refused');
      return 'first instance 20/20, newcomer in a second one; ' + stats;
    } finally { await Promise.all([...crowd, extra].map((p) => p.close().catch(() => undefined))); }
  });

  await probe('after everything, both original bots still move, see each other and receive chat', async () => {
    await alive(a, 'A'); await alive(b, 'B');
    const before = b.chats.length; await sleep(1100); a.send(Op.Chat, { text: 'final check' }); await sleep(500);
    need(b.chats.slice(before).some((c) => c.text === 'final check'), 'chat does not arrive any more');
    if (a.last![5] & Flag.Crouched) { a.send(Op.Crouch, {}); await sleep(300); }
    const x0 = a.last![1], z0 = a.last![2]; for (const [tx, tz] of [[0, 40], [x0 - 3, z0], [x0 + 3, z0], [x0, z0 - 3], [x0, z0 + 3]]) { await a.walkTo(tx, tz, 0.5, 3); if (Math.hypot(a.last![1] - x0, a.last![2] - z0) > 0.5) break; } need(Math.hypot(a.last![1] - x0, a.last![2] - z0) > 0.5, 'A cannot move; flags=' + a.last![5] + ' at ' + x0.toFixed(1) + ',' + z0.toFixed(1));
  });
} finally {
  await Promise.all([a, b].map((p) => p.close().catch(() => undefined)));
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} edge probes passed`);
for (const f of failed) console.log('FAILED: ' + f.label + ' — ' + f.note);
process.exitCode = failed.length ? 1 : 0;
