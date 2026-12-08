import { createHmac } from 'node:crypto';
import { Keypair } from '@solana/web3.js';
import { FAUCET_URL } from './config.js';

/**
 * Every wallet the service uses is derived from one master secret, so nothing but that secret has
 * to be stored. These are devnet wallets holding free test money: they let a player bet in one tap
 * without installing anything. The keys never leave the server.
 */
export function deriveKeypair(masterSecret: string, label: string): Keypair {
  if (!/^[0-9a-f]{64}$/i.test(masterSecret)) throw new Error('The markets service has no master secret yet. Run the setup script.');
  const seed = createHmac('sha256', Buffer.from(masterSecret, 'hex')).update('afterlife-markets/v1/' + label).digest();
  return Keypair.fromSeed(seed);
}

/** The resort's own wallet: creates the markets and earns the creator share of trading fees. */
export const builderKeypair = (secret: string) => deriveKeypair(secret, 'builder');
/** One wallet per player identity: `game:<nakama user id>`. */
export const playerKeypair = (secret: string, playerKey: string) => deriveKeypair(secret, 'player:' + playerKey);

export interface FaucetResult { ok: boolean; usdc?: number; sol?: number; retryAfterSecs?: number; error?: string }

/** pm-AMM's devnet faucet: 1,000 test USDC (and a little devnet SOL) per wallet per hour. */
export async function requestFaucet(wallet: string, role: 'player' | 'builder' = 'player', fetcher: typeof fetch = fetch): Promise<FaucetResult> {
  const res = await fetcher(FAUCET_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(role === 'player' ? { wallet, role } : { wallet }),
    signal: AbortSignal.timeout(30_000),
  }).catch((e: Error) => ({ ok: false, status: 0, error: e.message }) as const);
  if ('error' in res) return { ok: false, error: 'The test-money faucet could not be reached.' };
  const body: any = await res.json().catch(() => ({}));
  if (res.status === 429) {
    const after = Number(res.headers.get('retry-after') ?? body?.retryAfter ?? 3600);
    return { ok: false, retryAfterSecs: Number.isFinite(after) ? after : 3600, error: 'The faucet allows one top-up per hour.' };
  }
  if (!res.ok || !body?.ok) return { ok: false, error: typeof body?.error === 'string' ? body.error : `Faucet answered ${res.status}.` };
  return { ok: true, usdc: Number(body.amount ?? 0), sol: Number(body.sol ?? 0) };
}
