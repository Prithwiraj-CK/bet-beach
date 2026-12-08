import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PublicKey } from '@solana/web3.js';

/**
 * Settings come from environment variables, then from a private JSON file outside git
 * (default `.tools/trading.private.json`; `.tools` is ignored by git). The file is re-read when it
 * changes, so switching `tradingEnabled` off takes effect on the next request without a restart.
 *
 * Secrets are never logged, returned to players, or included in error messages.
 */
export interface TradingConfig {
  privyAppId: string;
  privyAppSecret: string;
  privySignerId: string;
  privySignerPrivateKey: string;
  privyPolicyId: string;
  /** Shared with the game server (its EMAIL_SIGN_IN_SECRET). With it and Privy set up, every account needs an email. */
  signInSecret: string;
  treasuryAddress: string;
  solanaRpcUrl: string;
  /** Kill switch. Real trading runs only when this is exactly true. */
  tradingEnabled: boolean;
  nakamaUrl: string;
  host: string;
  port: number;
  dataDir: string;
  limits: TradingLimits;
  /** Jupiter developer-portal API key (optional). Without one, Jupiter allows 0.5 prediction requests a second. */
  jupiterApiKey: string;
  /** Resort fee on a prediction buy, in basis points of the USDC staked (100 = 1%). */
  predictFeeBps: number;
  /** Resort fee on opening or closing a perps position, in basis points of its size (5 = 0.05%). */
  perpsFeeBps: number;
  /** Program IDs the owner has checked and allows in Jupiter transactions, beyond the built-in list. */
  extraPrograms: string[];
  /** The network the pm-AMM halls and pool race run on: real ('mainnet-beta', the default) or 'devnet' for a rehearsal with test USDC. */
  pmammNetwork: 'mainnet-beta' | 'devnet';
  /** Real-money pool race. Off unless the private file says exactly true. Only allowlisted players may bet. */
  raceRealEnabled: boolean;
  /** Largest single real race bet, and the most one player may bet on races per UTC day, in USDC. */
  raceRealMaxBetUsd: number;
  raceRealMaxDailyUsd: number;
  /** Game account ids (not emails) allowed to bet real money on the race. */
  raceRealAllow: string[];
  /** The Bookie Booth: real USDC put into pm-AMM markets as liquidity. Off unless the private file turns it on. */
  bookieRealEnabled?: boolean;
  /** Game account ids allowed to use it; `*` means every signed-in player. */
  bookieRealAllow?: string[];
  /** Most USDC one real deposit may be. */
  bookieRealMaxDepositUsd?: number;
  /** Real-money Trend bot. Off unless this is true or TREND_REAL_ENABLED=true is set. Off hides the section and its routes answer 404. */
  trendRealEnabled: boolean;
  /** The most collateral the bot may use for one player, in USDC. */
  trendRealCapUsd: number;
  /** Game account ids that may open and settle watch-party questions (demo money). Not read from the file: only WATCH_HOST_USER_IDS and the game owner's id. */
  watchHosts: string[];
  /** Judge mode (JUDGE_GUESTS=1): the sign-in screen also offers a guest account with test money only. */
  judgeGuests: boolean;
}

export interface TradingLimits {
  /** Largest position value one open may add, in SOL. */
  maxPositionSol: number;
  /** Total SOL a player may put into positions or withdraw per UTC day. */
  maxDailySol: number;
  /** Requests per player per minute (everything). */
  requestsPerMinute: number;
  /** Signed actions per player per minute. */
  signsPerMinute: number;
  /** Largest single prediction stake or perps collateral, in USDC. */
  maxTradeUsd: number;
  /** Total USDC a player may put into predictions and perps per UTC day. */
  maxDailyUsd: number;
  /** Highest perps leverage the desk offers (Jupiter allows more; the desk keeps it sane). */
  maxLeverage: number;
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const DEFAULTS: TradingConfig = {
  privyAppId: '',
  privyAppSecret: '',
  privySignerId: '',
  privySignerPrivateKey: '',
  privyPolicyId: '',
  signInSecret: '',
  treasuryAddress: '',
  solanaRpcUrl: 'https://api.mainnet-beta.solana.com',
  tradingEnabled: false,
  nakamaUrl: 'http://127.0.0.1:7350',
  host: '127.0.0.1',
  port: 7360,
  dataDir: path.join(root, '.tools/trading'),
  limits: { maxPositionSol: 5, maxDailySol: 20, requestsPerMinute: 90, signsPerMinute: 6, maxTradeUsd: 250, maxDailyUsd: 1000, maxLeverage: 20 },
  jupiterApiKey: '',
  predictFeeBps: 10,
  perpsFeeBps: 5,
  extraPrograms: [],
  pmammNetwork: 'mainnet-beta',
  raceRealEnabled: false,
  raceRealMaxBetUsd: 5,
  raceRealMaxDailyUsd: 25,
  raceRealAllow: [],
  bookieRealEnabled: false,
  bookieRealAllow: [],
  bookieRealMaxDepositUsd: 5,
  trendRealEnabled: false,
  trendRealCapUsd: 25,
  watchHosts: [],
  judgeGuests: false,
};

const ENV: Record<string, keyof TradingConfig> = {
  PRIVY_APP_ID: 'privyAppId',
  PRIVY_APP_SECRET: 'privyAppSecret',
  PRIVY_SIGNER_ID: 'privySignerId',
  PRIVY_SIGNER_PRIVATE_KEY: 'privySignerPrivateKey',
  PRIVY_POLICY_ID: 'privyPolicyId',
  EMAIL_SIGN_IN_SECRET: 'signInSecret',
  TRADING_TREASURY_ADDRESS: 'treasuryAddress',
  SOLANA_RPC_URL: 'solanaRpcUrl',
  TRADING_NAKAMA_URL: 'nakamaUrl',
  TRADING_HOST: 'host',
  TRADING_DATA_DIR: 'dataDir',
  JUPITER_API_KEY: 'jupiterApiKey',
};

export function configFilePath(env = process.env): string {
  return env.TRADING_CONFIG_FILE || path.join(root, '.tools/trading.private.json');
}

let cached: { file: string; mtime: number; config: TradingConfig } | null = null;

export function loadConfig(env = process.env): TradingConfig {
  const file = configFilePath(env);
  const mtime = existsSync(file) ? statSync(file).mtimeMs : 0;
  if (cached && cached.file === file && cached.mtime === mtime) return withEnv(cached.config, env);
  let fromFile: Partial<TradingConfig> = {};
  if (mtime) {
    try {
      fromFile = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      // A broken file must fail closed: trading off, and the owner sees why in the readiness list.
      fromFile = { tradingEnabled: false, privyAppId: '', treasuryAddress: '' };
      console.error(`[trading] ${file} is not valid JSON; real trading stays off until it is fixed.`);
    }
  }
  const config: TradingConfig = { ...DEFAULTS, ...pick(fromFile), limits: { ...DEFAULTS.limits, ...(fromFile.limits ?? {}) } };
  cached = { file, mtime, config };
  return withEnv(config, env);
}

const KEEP_DEFAULT_WHEN_EMPTY = new Set<keyof TradingConfig>(['solanaRpcUrl', 'nakamaUrl', 'host', 'dataDir']);

function pick(o: Partial<TradingConfig>): Partial<TradingConfig> {
  const out: Partial<TradingConfig> = {};
  for (const k of Object.keys(DEFAULTS) as (keyof TradingConfig)[]) {
    if (o[k] === undefined || k === 'limits') continue;
    const v = typeof o[k] === 'string' ? (o[k] as string).trim() : o[k];
    if (v === '' && KEEP_DEFAULT_WHEN_EMPTY.has(k)) continue;
    (out as any)[k] = v;
  }
  return out;
}

function cleanEnv(raw: string | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/^(['"])(.*)\1$/, '$2').trim();
}

function withEnv(base: TradingConfig, env: NodeJS.ProcessEnv): TradingConfig {
  const c: TradingConfig = { ...base, limits: { ...base.limits } };
  for (const [name, field] of Object.entries(ENV)) {
    const v = cleanEnv(env[name]);
    if (!v) continue;
    if (field === 'solanaRpcUrl' && !/^https?:\/\//i.test(v) && /^https?:\/\//i.test(c.solanaRpcUrl)) continue;
    (c as any)[field] = v;
  }
  if (env.TRADING_PORT) c.port = Number(env.TRADING_PORT);
  // The environment can only switch trading OFF, never on: the file is the one place to turn it on.
  if (cleanEnv(env.TRADING_ENABLED) === 'false') c.tradingEnabled = false;
  c.tradingEnabled = c.tradingEnabled === true;
  // Same rule for the real-money race: the file turns it on, the environment can only turn it off.
  if (cleanEnv(env.RACE_REAL_ENABLED) === 'false') c.raceRealEnabled = false;
  c.raceRealEnabled = c.raceRealEnabled === true;
  if (c.pmammNetwork !== 'devnet') c.pmammNetwork = 'mainnet-beta';
  c.raceRealMaxBetUsd = Number.isFinite(c.raceRealMaxBetUsd) && c.raceRealMaxBetUsd > 0 ? c.raceRealMaxBetUsd : DEFAULTS.raceRealMaxBetUsd;
  c.raceRealMaxDailyUsd = Number.isFinite(c.raceRealMaxDailyUsd) && c.raceRealMaxDailyUsd > 0 ? c.raceRealMaxDailyUsd : DEFAULTS.raceRealMaxDailyUsd;
  // The Trend bot: the file or TREND_REAL_ENABLED=true turns it on, TREND_REAL_ENABLED=false turns it off. The cap is clamped to 1..100.
  if (cleanEnv(env.TREND_REAL_ENABLED) === 'true') c.trendRealEnabled = true;
  if (cleanEnv(env.TREND_REAL_ENABLED) === 'false') c.trendRealEnabled = false;
  c.trendRealEnabled = c.trendRealEnabled === true;
  const envCap = Number(cleanEnv(env.TREND_REAL_CAP_USD));
  if (Number.isFinite(envCap) && envCap > 0) c.trendRealCapUsd = envCap;
  c.trendRealCapUsd = Number.isFinite(c.trendRealCapUsd) && c.trendRealCapUsd > 0 ? Math.min(100, c.trendRealCapUsd) : DEFAULTS.trendRealCapUsd;
  // Watch-party hosts: the game owner (the same id that manages the world) and anyone listed in WATCH_HOST_USER_IDS.
  c.judgeGuests = cleanEnv(env.JUDGE_GUESTS) === '1';
  c.watchHosts = [env.AFTERLIFE_ADMIN_USER_ID, ...String(env.WATCH_HOST_USER_IDS ?? '').split(',')].map((x) => cleanEnv(x ?? '')).filter(Boolean);
  // The Bookie Booth follows the same rule: the file turns it on, the environment can only turn it off.
  if (cleanEnv(env.BOOKIE_REAL_ENABLED) === 'false') c.bookieRealEnabled = false;
  c.bookieRealEnabled = c.bookieRealEnabled === true;
  c.bookieRealAllow = Array.isArray(c.bookieRealAllow) ? c.bookieRealAllow.filter((x) => typeof x === 'string' && x).map((x) => x.trim()) : [];
  c.bookieRealMaxDepositUsd = Number.isFinite(c.bookieRealMaxDepositUsd) && (c.bookieRealMaxDepositUsd as number) > 0 ? c.bookieRealMaxDepositUsd : 5;
  c.raceRealAllow = Array.isArray(c.raceRealAllow) ? c.raceRealAllow.filter((x) => typeof x === 'string' && x).map((x) => x.trim()) : [];
  return c;
}

export interface Readiness {
  /** Privy is configured, so players can link a wallet and see balances. */
  wallets: boolean;
  /** Everything needed to sign real transactions is present and the kill switch is on. */
  trading: boolean;
  /** Names (never values) of what is missing, in plain words for the owner. */
  missing: string[];
}

export function readiness(c: TradingConfig): Readiness {
  const missing: string[] = [];
  if (!c.privyAppId) missing.push('Privy app ID');
  if (!c.privyAppSecret) missing.push('Privy app secret');
  const wallets = missing.length === 0;
  if (!c.privySignerId) missing.push('Privy authorization key ID');
  if (!c.privySignerPrivateKey) missing.push('Privy authorization private key');
  else if (!/^(wallet-auth:)?[A-Za-z0-9+/=]{80,}$/.test(c.privySignerPrivateKey)) missing.push('Privy authorization private key (wrong format)');
  if (!c.privyPolicyId) missing.push('Privy policy ID');
  if (!c.treasuryAddress) missing.push('treasury wallet address');
  else if (!isWalletAddress(c.treasuryAddress)) missing.push('treasury wallet address (not a valid Solana address)');
  if (!/^https?:\/\//i.test(c.solanaRpcUrl)) missing.push('Solana RPC address (must start with https:// or http://)');
  if (!c.tradingEnabled) missing.push('tradingEnabled switch (off)');
  return { wallets, trading: missing.length === 0, missing };
}

/** A normal Solana wallet address (on the ed25519 curve, so not a program-owned account). */
export function isWalletAddress(s: string): boolean {
  if (typeof s !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return false;
  try {
    return PublicKey.isOnCurve(new PublicKey(s).toBytes());
  } catch {
    return false;
  }
}
