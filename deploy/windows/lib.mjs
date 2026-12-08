// Shared pieces of the Windows server setup. Plain Node, no Windows calls here, so it is tested on any computer.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const SETTINGS_TEMPLATE = `# Bet Beach: server settings.
# Fill in the values after each "=" and save. The game restarts by itself a few seconds later.
# Keep this file on this server only. Never send it to anyone.

# Your game's address without https://, for example play.yourdomain.com
# Leave empty for a temporary address (written to link.txt; it changes when the server restarts).
PUBLIC_HOST=

# Sign-in and player wallets: dashboard.privy.io. The game stays closed until the first two are filled in.
PRIVY_APP_ID=
PRIVY_APP_SECRET=
PRIVY_SIGNER_ID=
PRIVY_POLICY_ID=
# Optional: your own Solana RPC address and Jupiter API key
SOLANA_RPC_URL=
JUPITER_API_KEY=

# Voice chat: cloud.livekit.io. Leave empty to run without voice.
LIVEKIT_URL=
LIVEKIT_API_KEY=
LIVEKIT_API_SECRET=

# Optional: the account ID of the game owner (unlocks weather, time and bartender controls)
AFTERLIFE_ADMIN_USER_ID=

# A long phrase (at least 16 characters) that you also keep somewhere else. Without it no backups are made.
BACKUP_PASSPHRASE=

# Optional: only this IP address may use Remote Desktop. Leave empty if your home IP changes,
# or you can lock yourself out. Applied the next time you run setup.ps1.
RDP_ALLOW_FROM=
`;

/** KEY=VALUE lines. Copes with what Windows editors save: a byte-order mark, CRLF line ends, quotes. */
export function parseSettings(text) {
  const out = {};
  for (const line of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2').trim();
    if (value) out[m[1]] = value;
  }
  return out;
}

export function readSettings(file) {
  // Notepad can be told to save UTF-16; read that too rather than silently seeing an empty file.
  const raw = readFileSync(file);
  return parseSettings(raw[0] === 0xff && raw[1] === 0xfe ? raw.toString('utf16le') : raw.toString('utf8'));
}

/** The public host name, or '' for a temporary address. Accepts a pasted https://host/ too. */
export function publicHost(settings) {
  const host = (settings.PUBLIC_HOST || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
  if (host && !/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(host))
    throw new Error('PUBLIC_HOST must be a plain host name such as play.yourdomain.com');
  return host;
}

/** Why the game may not be opened to players yet, in plain words. Empty when it may. */
export function blockers(settings) {
  const out = [];
  if (!settings.PRIVY_APP_ID) out.push('PRIVY_APP_ID is empty (every account needs an email sign-in)');
  if (!settings.PRIVY_APP_SECRET) out.push('PRIVY_APP_SECRET is empty (every account needs an email sign-in)');
  try {
    publicHost(settings);
  } catch (error) {
    out.push(error.message);
  }
  return out;
}

export function warnings(settings) {
  const out = [];
  if (!settings.PRIVY_SIGNER_ID || !settings.PRIVY_POLICY_ID) out.push('PRIVY_SIGNER_ID / PRIVY_POLICY_ID are empty: players get no wallet');
  if (settings.TRADING_ENABLED === 'true' && !realTrading(settings)) out.push('TRADING_ENABLED is true but the signing key, treasury address, signer ID or policy ID is missing: real trading stays OFF');
  if (realTrading(settings)) out.push('REAL-MONEY TRADING IS ON');
  if (!(settings.LIVEKIT_URL && settings.LIVEKIT_API_KEY && settings.LIVEKIT_API_SECRET)) out.push('LiveKit values are incomplete: voice chat is off');
  if (!settings.PUBLIC_HOST) out.push('PUBLIC_HOST is empty: using a temporary address that changes on every restart');
  if ((settings.BACKUP_PASSPHRASE || '').length < 16) out.push('BACKUP_PASSPHRASE is missing or short: no backups are being made');
  return out;
}

const token = (bytes = 32) => randomBytes(bytes).toString('hex');

/** Random server keys, made once and then kept. Nakama's built-in defaults are public, so none may be left. */
export function ensureSecrets(file) {
  const secrets = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  let changed = false;
  for (const name of ['sessionKey', 'refreshKey', 'httpKey', 'consoleKey', 'consolePassword', 'signInSecret', 'dbPassword', 'dbAdminPassword']) {
    if (!secrets[name]) {
      secrets[name] = token();
      changed = true;
    }
  }
  if (changed) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(secrets, null, 2) + '\n', { mode: 0o600 });
  }
  return secrets;
}

export const PORTS = { nakama: 7350, console: 7351, trading: 7360, markets: 7361, web: 8080, db: 5432 };

/** PORT_WEB=… and friends in the settings move a port (used for testing beside another copy of the game). */
export function ports(settings) {
  const out = { ...PORTS };
  for (const name of Object.keys(out)) {
    const value = Number(settings[`PORT_${name.toUpperCase()}`]);
    if (Number.isInteger(value) && value > 0) out[name] = value;
  }
  return out;
}

export function layout(home) {
  const data = path.join(home, 'data');
  return {
    home,
    data,
    logs: path.join(home, 'logs'),
    backups: path.join(home, 'backups'),
    tools: path.join(home, 'tools'),
    releases: path.join(home, 'releases'),
    settings: path.join(home, 'settings.env'),
    secrets: path.join(home, 'secrets.json'),
    markets: path.join(home, 'markets.private.json'),
    nakamaConfig: path.join(data, 'nakama.yml'),
    nakamaData: path.join(data, 'nakama'),
    tradingData: path.join(data, 'trading'),
    marketsData: path.join(data, 'markets'),
    status: path.join(data, 'status.json'),
    link: path.join(home, 'link.txt'),
  };
}

export const database = (settings, secrets) => ({
  host: '127.0.0.1',
  port: ports(settings).db,
  name: settings.DB_NAME || 'sol_resort',
  user: settings.DB_USER || 'sol_resort',
  password: secrets.dbPassword,
});

/** Judge mode: a "try it as a guest" button with devnet test money only. On unless JUDGE_GUESTS=0. */
export const judgeGuests = (settings) => String(settings.JUDGE_GUESTS ?? '1').trim() !== '0';

const quote = JSON.stringify; // a JSON string is also a valid YAML string

/** Everything machine-specific for Nakama, secrets included, so none of it appears on a command line. */
export function nakamaConfig({ settings, secrets, paths, release }) {
  const p = ports(settings);
  const db = database(settings, secrets);
  const env = [`EMAIL_SIGN_IN_SECRET=${secrets.signInSecret}`];
  // Judge mode (test-money guest accounts) is on unless settings.env says JUDGE_GUESTS=0.
  if (judgeGuests(settings)) env.push('JUDGE_GUESTS=1');
  for (const name of ['LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET', 'AFTERLIFE_ADMIN_USER_ID'])
    if (settings[name]) env.push(`${name}=${settings[name]}`);
  return [
    'name: sol-resort',
    `data_dir: ${quote(paths.nakamaData)}`,
    'database:',
    '  address:',
    `    - ${quote(`${db.user}:${db.password}@${db.host}:${db.port}/${db.name}?sslmode=disable`)}`,
    'runtime:',
    `  path: ${quote(path.join(release, 'server/nakama/build'))}`,
    `  http_key: ${quote(secrets.httpKey)}`,
    '  js_min_count: 4',
    '  js_max_count: 16',
    '  lua_min_count: 0',
    '  js_entrypoint: index.js',
    '  env:',
    ...env.map((line) => `    - ${quote(line)}`),
    'socket:',
    // The web page reaches Nakama from this machine only; nothing here listens to the internet.
    '  address: "127.0.0.1"',
    `  port: ${p.nakama}`,
    '  server_key: defaultkey',
    '  max_message_size_bytes: 16384',
    'session:',
    `  encryption_key: ${quote(secrets.sessionKey)}`,
    `  refresh_encryption_key: ${quote(secrets.refreshKey)}`,
    '  token_expiry_sec: 86400',
    '  refresh_token_expiry_sec: 2592000',
    'match:',
    '  input_queue_size: 256',
    '  call_queue_size: 256',
    'console:',
    '  address: "127.0.0.1"',
    `  port: ${p.console}`,
    '  username: admin',
    `  password: ${quote(secrets.consolePassword)}`,
    `  signing_key: ${quote(secrets.consoleKey)}`,
    'logger:',
    '  level: INFO',
    '  stdout: true',
    '',
  ].join('\n');
}

const base = (env) => {
  // Start from the machine's environment but without anything the game would read as a setting.
  const out = { ...env };
  for (const name of Object.keys(out)) if (/^(PRIVY_|TRADING_|MARKETS_|LIVEKIT_|JUPITER_|SOLANA_|EMAIL_SIGN_IN|NAKAMA_|RACE_PROXY|PUBLIC_HOST)/.test(name)) delete out[name];
  return out;
};

export function tradingEnv({ settings, secrets, paths }, env = process.env) {
  const p = ports(settings);
  const out = {
    ...base(env),
    // No private trading file on this server. Real trading runs only when the owner has put the exact
    // word "true" in settings.env AND the signing key and treasury address are there too (see realTrading).
    // The trading service takes "on" only from a file, never from the environment: the supervisor writes this file when real trading is on.
    TRADING_CONFIG_FILE: path.join(paths.data, realTrading(settings) ? 'real-trading.json' : 'real-trading-not-set-up.json'),
    TRADING_ENABLED: realTrading(settings) ? 'true' : 'false',
    // Off unless settings.env says so (below); the machine's own environment cannot switch the Trend bot on.
    TREND_REAL_ENABLED: 'false',
    TREND_REAL_KILL: 'false',
    TRADING_DATA_DIR: paths.tradingData,
    TRADING_HOST: '127.0.0.1',
    TRADING_PORT: String(p.trading),
    TRADING_NAKAMA_URL: `http://127.0.0.1:${p.nakama}`,
    EMAIL_SIGN_IN_SECRET: secrets.signInSecret,
    JUDGE_GUESTS: judgeGuests(settings) ? '1' : '0',
  };
  // AFTERLIFE_ADMIN_USER_ID (the owner) and WATCH_HOST_USER_IDS are who may host watch-party questions, which use demo money only.
  const names = ['PRIVY_APP_ID', 'PRIVY_APP_SECRET', 'PRIVY_SIGNER_ID', 'PRIVY_POLICY_ID', 'SOLANA_RPC_URL', 'JUPITER_API_KEY', 'AFTERLIFE_ADMIN_USER_ID', 'WATCH_HOST_USER_IDS'];
  // The signing key and treasury address go to the trading service only when real trading is switched on.
  if (realTrading(settings)) names.push('PRIVY_SIGNER_PRIVATE_KEY', 'TRADING_TREASURY_ADDRESS');
  for (const name of names) if (settings[name]) out[name] = settings[name];
  // The real-money Trend bot switches (it is off unless TREND_REAL_ENABLED is exactly true), only once real trading is on.
  if (realTrading(settings)) for (const name of ['TREND_REAL_ENABLED', 'TREND_REAL_CAP_USD', 'TREND_REAL_KILL']) if (settings[name]) out[name] = settings[name];
  return out;
}

/** Real-money trading is on only when settings.env says exactly TRADING_ENABLED=true and everything it needs is present. */
export function realTrading(settings) {
  return settings.TRADING_ENABLED === 'true' && Boolean(settings.PRIVY_SIGNER_PRIVATE_KEY && settings.TRADING_TREASURY_ADDRESS && settings.PRIVY_SIGNER_ID && settings.PRIVY_POLICY_ID);
}

export function marketsEnv({ settings, paths }, env = process.env) {
  const p = ports(settings);
  // The key only raises Jupiter's rate limit for reading the arena's 5-minute rounds; this service holds no money keys.
  return { ...base(env), ...(settings.JUPITER_API_KEY ? { JUPITER_API_KEY: settings.JUPITER_API_KEY } : {}), MARKETS_CONFIG: paths.markets, MARKETS_PORT: String(p.markets), NAKAMA_URL: `http://127.0.0.1:${p.nakama}` };
}

export function webEnv({ settings }, env = process.env) {
  const p = ports(settings);
  return {
    ...base(env),
    PUBLIC_HOST: publicHost(settings),
    NAKAMA_PROXY_TARGET: `http://127.0.0.1:${p.nakama}`,
    TRADING_PROXY_TARGET: `http://127.0.0.1:${p.trading}`,
    RACE_PROXY_TARGET: `http://127.0.0.1:${p.markets}`,
  };
}

/** The private file of the pool race (devnet test money). Its data must live outside the release folder. */
export function ensureMarketsConfig(paths, settings = {}) {
  if (existsSync(paths.markets)) return false;
  mkdirSync(path.dirname(paths.markets), { recursive: true });
  writeFileSync(paths.markets, JSON.stringify({ masterSecret: token(), dataDir: paths.marketsData }, null, 2) + '\n', { mode: 0o600 });
  return true;
}
