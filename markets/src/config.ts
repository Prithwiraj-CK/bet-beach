import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Settings for the friends' markets service. They come from a private JSON file outside git
 * (default `.tools/markets.private.json`; `.tools` is ignored), then from environment variables.
 * The file is re-read when it changes. Secrets are never logged or sent to players.
 *
 * This service only ever runs on Solana devnet, with test money: see `DEVNET_GENESIS`.
 */
export interface MarketsConfig {
  /** 64 hex characters. Every wallet the service uses is derived from it. Never share it. */
  masterSecret: string;
  rpcUrl: string;
  /** Game server(s) that vouch for players' sessions; comma separated. */
  nakamaUrl: string;
  host: string;
  port: number;
  dataDir: string;
  /** Minutes, after trading ends, the creator has to report the result. */
  proposeMinutes: number;
  disputeMinutes: number;
  voteMinutes: number;
  /** Seconds after trading ends before anyone may refund an unresolved market on chain. */
  voidGraceSecs: number;
}

export const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
export const MAINNET_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
export const PROGRAM_ID = 'GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y';
/** pm-AMM's mock USDC on devnet (6 decimals). Never the mainnet mint. */
export const DEVNET_USDC = '3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ';
export const FAUCET_URL = 'https://pm-amm-devnet.vercel.app/api/faucet';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const configFile = () => process.env.MARKETS_CONFIG || path.join(root, '.tools/markets.private.json');

const DEFAULTS: MarketsConfig = {
  masterSecret: '',
  rpcUrl: 'https://api.devnet.solana.com',
  nakamaUrl: 'http://127.0.0.1:7350',
  host: '127.0.0.1',
  port: 7361,
  dataDir: path.join(root, '.tools/markets'),
  proposeMinutes: 20,
  disputeMinutes: 10,
  voteMinutes: 20,
  voidGraceSecs: 2 * 3600,
};

let cached: { mtime: number; value: MarketsConfig } | null = null;

export function loadConfig(): MarketsConfig {
  const file = configFile();
  const mtime = existsSync(file) ? statSync(file).mtimeMs : 0;
  if (cached && cached.mtime === mtime) return cached.value;
  let fromFile: Partial<MarketsConfig> = {};
  if (mtime) {
    try { fromFile = JSON.parse(readFileSync(file, 'utf8')); } catch { throw new Error(`Could not read ${path.basename(file)}: it is not valid JSON.`); }
  }
  const env: Partial<MarketsConfig> = {};
  if (process.env.MARKETS_PORT) env.port = Number(process.env.MARKETS_PORT);
  if (process.env.NAKAMA_URL) env.nakamaUrl = process.env.NAKAMA_URL;
  const value = { ...DEFAULTS, ...fromFile, ...env };
  if (value.masterSecret && !/^[0-9a-f]{64}$/i.test(value.masterSecret)) throw new Error('masterSecret must be 64 hex characters.');
  cached = { mtime, value };
  return value;
}
