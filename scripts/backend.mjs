// Starts the local backend: LiveKit (dev mode) + Nakama (with migrations) against local Postgres.
// Usage: node scripts/backend.mjs   (reads optional settings from .env, see .env.example)
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, watch, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (existsSync(path.join(root, '.env'))) {
  for (const line of readFileSync(path.join(root, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

const env = process.env;
const nakamaBin = env.NAKAMA_BIN || path.join(root, '.tools/nakama/nakama');
const database = env.DATABASE_ADDRESS || `${userInfo().username}@127.0.0.1:5432/afterlife?sslmode=disable`;
const livekitUrl = env.LIVEKIT_URL || 'ws://127.0.0.1:7880';
const livekitKey = env.LIVEKIT_API_KEY || 'devkey';
const livekitSecret = env.LIVEKIT_API_SECRET || 'secret';
const useDevLivekit = !env.LIVEKIT_API_KEY;

// Set: every account needs an email (see docs/EMAIL-SIGN-IN.md). The game server and the trading service share it.
if (env.EMAIL_SIGN_IN_SECRET && env.EMAIL_SIGN_IN_SECRET.length < 32) {
  console.error('EMAIL_SIGN_IN_SECRET is too short: use at least 32 random characters.');
  process.exit(1);
}

if (!existsSync(nakamaBin)) {
  console.error(`Nakama binary not found at ${nakamaBin}. See README → Setup.`);
  process.exit(1);
}

const children = [];
function run(name, cmd, args, color) {
  const child = spawn(cmd, args, { cwd: root, env: process.env });
  const tag = `\x1b[${color}m[${name}]\x1b[0m `;
  const pipe = (stream) => {
    let buf = '';
    stream.on('data', (d) => {
      buf += d.toString();
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const l of lines) if (l.trim()) process.stdout.write(tag + l + '\n');
    });
  };
  pipe(child.stdout);
  pipe(child.stderr);
  child.on('exit', (code) => {
    if (child.restarting) return;
    console.log(`${tag}exited with code ${code}`);
    shutdown(code ?? 1);
  });
  children.push(child);
  return child;
}

let shuttingDown = false;
function shutdown(code) {
  shuttingDown = true;
  for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
  setTimeout(() => process.exit(code), 300);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

// 1. Database migrations (idempotent).
const mig = spawnSync(nakamaBin, ['migrate', 'up', '--database.address', database], { cwd: root, encoding: 'utf8' });
if (mig.status !== 0) {
  console.error(mig.stdout, mig.stderr, '\nDatabase migration failed. Is PostgreSQL running and does the database exist? See README.');
  process.exit(1);
}

// 2. LiveKit. In dev mode it uses the documented dev key pair (devkey / secret) on 127.0.0.1:7880.
if (useDevLivekit) run('livekit', 'livekit-server', ['--dev', '--bind', '127.0.0.1'], '35');

// 3. Nakama. Machine-specific settings (paths, secrets) go into a generated config merged over the
// checked-in one, so nothing secret is committed. Nakama's built-in session and HTTP keys are
// public defaults: anyone knowing them could forge sign-ins once the server is reachable from the
// internet, so random keys are generated once per machine and kept in .tools/secrets.json.
const secretsFile = path.join(root, '.tools/secrets.json');
let secrets = {};
try {
  secrets = JSON.parse(readFileSync(secretsFile, 'utf8'));
} catch {
  /* first run */
}
for (const k of ['sessionKey', 'refreshKey', 'httpKey']) secrets[k] ||= randomBytes(32).toString('hex');
mkdirSync(path.dirname(secretsFile), { recursive: true });
writeFileSync(secretsFile, JSON.stringify(secrets, null, 2), { mode: 0o600 });

const generated = path.join(root, '.tools/nakama-local.yml');
writeFileSync(
  generated,
  [
    'runtime:',
    `  path: ${JSON.stringify(path.join(root, 'server/nakama/build'))}`,
    '  env:',
    `    - ${JSON.stringify(`LIVEKIT_URL=${livekitUrl}`)}`,
    `    - ${JSON.stringify(`LIVEKIT_API_KEY=${livekitKey}`)}`,
    `    - ${JSON.stringify(`LIVEKIT_API_SECRET=${livekitSecret}`)}`,
    ...(env.AFTERLIFE_ADMIN_USER_ID ? [`    - ${JSON.stringify(`AFTERLIFE_ADMIN_USER_ID=${env.AFTERLIFE_ADMIN_USER_ID}`)}`] : []),
    ...(env.EMAIL_SIGN_IN_SECRET ? [`    - ${JSON.stringify(`EMAIL_SIGN_IN_SECRET=${env.EMAIL_SIGN_IN_SECRET}`)}`] : []),
    `  http_key: ${JSON.stringify(secrets.httpKey)}`,
    'session:',
    `  encryption_key: ${JSON.stringify(secrets.sessionKey)}`,
    `  refresh_encryption_key: ${JSON.stringify(secrets.refreshKey)}`,
    'console:',
    `  password: ${JSON.stringify(env.NAKAMA_CONSOLE_PASSWORD || 'afterlife-dev')}`,
    `data_dir: ${JSON.stringify(path.join(root, '.tools/nakama-data'))}`,
    '',
  ].join('\n'),
);
const nakamaArgs = ['--config', 'server/nakama/config.yml', '--config', generated, '--database.address', database];
let nakama = run('nakama', nakamaBin, nakamaArgs, '36');

// Nakama loads runtime modules only at startup: restart it when the bundle is rebuilt.
const bundle = path.join(root, 'server/nakama/build/index.js');
let timer = null;
if (existsSync(bundle)) {
  watch(bundle, () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      console.log('\x1b[36m[nakama]\x1b[0m module changed, restarting…');
      nakama.restarting = true;
      nakama.once('exit', () => {
        children.splice(children.indexOf(nakama), 1);
        nakama = run('nakama', nakamaBin, nakamaArgs, '36');
      });
      nakama.kill('SIGTERM');
    }, 400);
  });
}

// 4. Trading service (trading/): Privy wallets and Jupiter prediction and perps trading for the two halls.
// Real trading stays off until the owner fills in .tools/trading.private.json (see docs/TRADING-SETUP.md).
// It runs apart from the game: if it stops, the island keeps running and it restarts after 5 seconds.
// Set TRADING_SERVICE=off in .env to not start it.
if (env.TRADING_SERVICE !== 'off') {
  const startTrading = () => {
    const child = run('trading', process.execPath, ['--import', 'tsx', 'trading/src/main.ts'], '33');
    child.restarting = true; // its exit must not stop the backend
    child.on('exit', (code) => {
      children.splice(children.indexOf(child), 1);
      if (shuttingDown) return;
      console.log(`\x1b[33m[trading]\x1b[0m stopped (code ${code}); restarting in 5 s`);
      setTimeout(startTrading, 5000);
    });
  };
  startTrading();
}

// 5. Markets service (markets/): friends' prediction markets on Solana devnet with test money.
// It starts once `npm run markets:setup` has made .tools/markets.private.json. MARKETS_SERVICE=off skips it.
if (env.MARKETS_SERVICE !== 'off' && existsSync(path.join(root, '.tools/markets.private.json')) && existsSync(path.join(root, 'node_modules/@pm-amm/sdk'))) {
  const startMarkets = () => {
    const child = run('markets', process.execPath, ['--import', 'tsx', 'markets/src/main.ts'], '35');
    child.restarting = true; // its exit must not stop the backend
    child.on('exit', (code) => {
      children.splice(children.indexOf(child), 1);
      if (shuttingDown) return;
      console.log(`\x1b[35m[markets]\x1b[0m stopped (code ${code}); restarting in 10 s`);
      setTimeout(startMarkets, 10_000);
    });
  };
  startMarkets();
}
