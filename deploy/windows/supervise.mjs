// Keeps the whole game running: starts each part in order, restarts whatever stops, and restarts everything
// when the settings file changes. Windows starts this at boot (see setup.mjs). It runs on macOS and Linux too.
//   node deploy/windows/supervise.mjs --home C:\sol-resort
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { realFileContent } from './race-real.mjs';
import { realTrading, blockers, ensureSecrets, layout, nakamaConfig, ports, publicHost, readSettings, tradingEnv, marketsEnv, webEnv, warnings } from './lib.mjs';

const argument = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const release = path.resolve(argument('--release', fileURLToPath(new URL('../..', import.meta.url))));
const home = path.resolve(argument('--home', (process.platform === 'win32' ? 'C:\\sol-resort' : '/opt/sol-resort')));
const paths = layout(home);
const exe = (name) => (process.platform === 'win32' ? `${name}.exe` : name);
const nakamaBin = process.env.NAKAMA_BIN || path.join(paths.tools, 'nakama', exe('nakama'));
const tunnelBin = process.env.CLOUDFLARED_BIN || path.join(paths.tools, exe('cloudflared'));

for (const folder of [paths.data, paths.logs, paths.nakamaData, paths.tradingData, paths.marketsData]) mkdirSync(folder, { recursive: true });

const LOG_LIMIT = 20 * 1024 * 1024;
function log(name, text) {
  const file = path.join(paths.logs, `${name}.log`);
  try {
    // One older copy is kept, so logs can never fill the disk.
    if (existsSync(file) && statSync(file).size > LOG_LIMIT) renameSync(file, `${file}.old`);
    appendFileSync(file, text.endsWith('\n') ? text : `${text}\n`);
  } catch {
    /* a log that cannot be written must not stop the game */
  }
}
const say = (text) => {
  console.log(`[resort] ${text}`);
  log('supervisor', `${new Date().toISOString()} ${text}`);
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const services = new Map();
let generation = 0;

function keepRunning(name, command, args, env, mine, onText) {
  const state = services.get(name) ?? { name, restarts: 0, delay: 2000, child: null };
  services.set(name, state);
  const started = Date.now();
  const child = spawn(command, args, { cwd: release, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  state.child = child;
  state.since = new Date(started).toISOString();
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (data) => {
      const text = data.toString();
      log(name, text);
      onText?.(text);
    });
  let ended = false;
  const end = async (why) => {
    if (ended) return;
    ended = true;
    state.child = null;
    if (mine !== generation) return;
    state.delay = Date.now() - started > 60_000 ? 2000 : Math.min(state.delay * 2, 60_000);
    state.restarts++;
    say(`${name} stopped (${why}); starting it again in ${state.delay / 1000} s. Details: logs/${name}.log`);
    await wait(state.delay);
    if (mine === generation) keepRunning(name, command, args, env, mine, onText);
  };
  child.on('error', (error) => end(error.message));
  child.on('exit', (code, signal) => end(`code ${code ?? signal}`));
}

async function stopAll() {
  generation++;
  const running = [...services.values()].map((s) => s.child).filter(Boolean);
  const exits = running.map((child) => new Promise((resolve) => child.once('exit', resolve)));
  for (const child of running) child.kill('SIGTERM');
  await Promise.race([Promise.all(exits), wait(10_000)]);
  for (const child of running) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  services.clear();
}

const portFree = (port) =>
  new Promise((resolve) => {
    const probe = net.createServer().once('error', () => resolve(false)).once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, '127.0.0.1');
  });

async function answers(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(3000) })).status;
  } catch {
    return 0;
  }
}

function once(command, args, env) {
  return new Promise((resolve) => {
    let output = '';
    const child = spawn(command, args, { cwd: release, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => (output += d));
    child.on('error', (error) => resolve({ code: 1, output: error.message }));
    child.on('exit', (code) => resolve({ code, output }));
  });
}

async function startAll() {
  const mine = ++generation;
  const current = () => mine === generation;
  if (!existsSync(paths.settings)) return say(`Waiting: ${paths.settings} does not exist. Run the setup script (setup.ps1 on Windows, setup.sh on Linux).`);
  const settings = readSettings(paths.settings);
  const missing = blockers(settings);
  if (missing.length) return say(`The game stays closed until the settings are filled in (${paths.settings}): ${missing.join('; ')}`);
  for (const warning of warnings(settings)) say(`Note: ${warning}`);

  const secrets = ensureSecrets(paths.secrets);
  const context = { settings, secrets, paths, release };
  const p = ports(settings);
  writeFileSync(paths.nakamaConfig, nakamaConfig(context), { mode: 0o600 });
  for (const [name, port] of [['game server', p.nakama], ['trading service', p.trading], ['web page', p.web]])
    if (!(await portFree(port))) return say(`Port ${port} (${name}) is already in use, so nothing was started.`);

  // After a reboot the database may need a while.
  for (let attempt = 1; current(); attempt++) {
    const result = await once(nakamaBin, ['migrate', 'up', '--config', paths.nakamaConfig], process.env);
    if (result.code === 0) break;
    log('nakama', result.output);
    if (attempt % 6 === 1) say('Waiting for the database (details in logs/nakama.log)…');
    await wait(5000);
  }
  if (!current()) return;

  keepRunning('nakama', nakamaBin, ['--config', paths.nakamaConfig], process.env, mine);
  for (let i = 0; i < 120 && current() && (await answers(`http://127.0.0.1:${p.nakama}/healthcheck`)) !== 200; i++) await wait(500);
  if (!current()) return;
  // The trading service switches real trading on only from this private file; it exists only while settings.env turns it on.
  const realFile = path.join(paths.data, 'real-trading.json');
  if (realTrading(settings)) writeFileSync(realFile, JSON.stringify(realFileContent(settings), null, 2) + '\n', { mode: 0o600 });
  else rmSync(realFile, { force: true });
  keepRunning('trading', process.execPath, ['--import', 'tsx', 'trading/src/main.ts'], tradingEnv(context), mine);
  if (existsSync(paths.markets)) keepRunning('markets', process.execPath, ['--import', 'tsx', 'markets/src/main.ts'], marketsEnv(context), mine);
  keepRunning(
    'web',
    process.execPath,
    ['node_modules/vite/bin/vite.js', 'preview', 'client', '--configLoader', 'runner', '--host', '127.0.0.1', '--port', String(p.web), '--strictPort'],
    webEnv(context),
    mine,
  );

  if (!publicHost(settings)) {
    let announced = false;
    writeFileSync(paths.link, 'Starting a temporary address…\n');
    keepRunning('tunnel', tunnelBin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${p.web}`], process.env, mine, (text) => {
      const url = text.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/)?.[0];
      if (url && !announced) {
        announced = true;
        writeFileSync(paths.link, `${url}\nAdd this address in dashboard.privy.io (Allowed origins), or sign-in will not work.\n`);
        say(`Temporary address: ${url}`);
      }
    });
  } else writeFileSync(paths.link, `https://${publicHost(settings)}\n`);
  say('All parts started.');
}

async function writeStatus() {
  const parts = Object.fromEntries([...services.values()].map((s) => [s.name, { running: !!s.child, restarts: s.restarts, since: s.since }]));
  try {
    writeFileSync(paths.status, JSON.stringify({ at: new Date().toISOString(), release, parts }, null, 2));
  } catch {
    /* try again next time */
  }
}

const stamp = () => (existsSync(paths.settings) ? statSync(paths.settings).mtimeMs : 0);
let seen = stamp();
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    say('Stopping…');
    await stopAll();
    process.exit(0);
  });
process.on('uncaughtException', (error) => {
  say(`Unexpected error: ${error.stack}`);
  process.exit(1); // Windows starts the supervisor again.
});

say(`Starting from ${release}`);
const launch = () => startAll().catch((error) => say(`Could not start: ${error.message}`));
launch();
setInterval(writeStatus, 5000);
setInterval(async () => {
  const now = stamp();
  if (now === seen || stopping) return;
  seen = now;
  say('Settings changed; restarting the game.');
  await stopAll();
  launch();
}, 3000);
