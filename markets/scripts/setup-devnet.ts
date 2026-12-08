/**
 * One-time setup for the markets service, on Solana devnet only.
 * - Creates `.tools/markets.private.json` with a new master secret if there is none (kept out of git).
 * - Funds the resort's builder wallet from pm-AMM's devnet faucet (test USDC and SOL).
 * Prints public addresses only.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { configFile, loadConfig } from '../src/config.js';
import { Chain } from '../src/chain.js';
import { builderKeypair, requestFaucet } from '../src/wallets.js';

const file = configFile();
if (!existsSync(file)) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify({ masterSecret: randomBytes(32).toString('hex') }, null, 2) + '\n', { mode: 0o600 });
  console.log('Created', path.relative(process.cwd(), file), '(private: never share or commit it).');
}
const cfg = loadConfig();
const chain = new Chain(cfg.rpcUrl);
await chain.assertDevnet();
const builder = builderKeypair(cfg.masterSecret);
console.log('Builder wallet (public):', builder.publicKey.toBase58());
console.log('Before:', await chain.balances(builder.publicKey));
const r = await requestFaucet(builder.publicKey.toBase58(), 'builder');
console.log('Faucet:', r.ok ? `+${r.usdc} test USDC, +${r.sol} SOL` : r.error);
if ((await chain.balances(builder.publicKey)).sol < 0.3) {
  const sig = await chain.connection.requestAirdrop(builder.publicKey, 1_000_000_000).catch((e: Error) => { console.log('Airdrop refused:', e.message.slice(0, 120)); return null; });
  if (sig) { await chain.connection.confirmTransaction(sig, 'confirmed'); console.log('Airdropped 1 devnet SOL.'); }
}
console.log('After:', await chain.balances(builder.publicKey));
