(() => {
  const $ = (id) => document.getElementById(id);
  const fmt = (n, d = 0) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });
  const ago = (t) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? s + 's ago' : s < 3600 ? Math.round(s / 60) + 'm ago' : s < 86400 ? Math.round(s / 3600) + 'h ago' : Math.round(s / 86400) + 'd ago'; };
  const td = (text, cls) => { const el = document.createElement('td'); el.textContent = text; if (cls) el.className = cls; return el; };

  function cells(s) {
    const items = [
      ['In the arena now', s.inArenaNow || 0, 'live'],
      ['Arena rounds', s.arena ? s.arena.rounds : '—'], ['Arena rounds settled', s.arena ? s.arena.settled : '—'],
      ['On-chain pm-AMM transactions', s.onchainTx ?? '—'],
      ['Players', s.players], ['Traders', s.traders], ['Markets run', s.markets],
      ['Stakes placed', s.stakes.count], ['Staked (test USDC)', fmt(s.stakes.usdc, 0)],
      ['Trades', s.trades.count], ['Traded volume (test USDC)', fmt(s.trades.usdc, 0)],
      ['Paid out (test USDC)', fmt(s.payouts.usdc, 0)],
      ['Markets settled', s.closed],
    ];
    const box = $('cells'); box.replaceChildren();
    for (const [label, value, cls] of items) {
      const c = document.createElement('div'); c.className = 'cell' + (cls ? ' ' + cls : '');
      const b = document.createElement('b'); b.textContent = value; const sp = document.createElement('span'); sp.textContent = label;
      c.append(b, sp); box.append(c);
    }
    const p = $('program'); p.href = s.programLink; p.firstElementChild.textContent = s.program;
    const body = $('recent').tBodies[0]; body.replaceChildren();
    if (!s.recent.length) { const tr = document.createElement('tr'); const c = td('No transactions yet. Be the first.'); c.colSpan = 4; tr.append(c); body.append(tr); }
    for (const r of s.recent) {
      const tr = document.createElement('tr');
      const link = document.createElement('a'); link.href = r.link; link.target = '_blank'; link.rel = 'noopener'; link.textContent = r.sig.slice(0, 8) + '…';
      const cell = document.createElement('td'); cell.append(link);
      tr.append(td(ago(r.at)), td(r.kind), td(r.usdc == null ? '—' : fmt(r.usdc, 2)), cell); body.append(tr);
    }
  }
  function leaders(list) {
    const body = $('leaders').tBodies[0]; body.replaceChildren();
    if (!list.length) { const tr = document.createElement('tr'); const c = td('Nobody yet. Settled questions put people here.'); c.colSpan = 7; tr.append(c); body.append(tr); return; }
    list.forEach((l, i) => {
      const tr = document.createElement('tr');
      tr.append(td(String(i + 1)), td(l.name), td(String(l.points)), td(l.wins + ' of ' + l.calls), td(String(l.contrarianWins)), td(l.hitRate + '%'), td((l.net >= 0 ? '+' : '') + fmt(l.net, 2), l.net >= 0 ? 'up' : 'down'));
      body.append(tr);
    });
  }
  async function load() {
    try {
      const [s, l] = await Promise.all([fetch('/demo-markets/stats').then((r) => r.ok ? r.json() : Promise.reject(r.status)), fetch('/demo-markets/public-leaderboard').then((r) => r.ok ? r.json() : [])]);
      cells(s); leaders(Array.isArray(l) ? l : []);
      nextAt = Number(s.nextRoundAt) || 0; tick();
      $('status').textContent = 'Updated ' + new Date(s.updatedAt).toLocaleTimeString() + '. Refreshes every 15 seconds.';
    } catch {
      $('status').textContent = 'The markets service is not answering right now. Try again in a minute.';
    }
  }
  let nextAt = 0;
  function tick() {
    const left = Math.round((nextAt - Date.now()) / 1000);
    $('next').textContent = nextAt && left > 0 ? 'Next Call It Arena round opens in ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') + '.' : '';
  }
  load(); setInterval(load, 15000); setInterval(tick, 1000);
})();
