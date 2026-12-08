import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { User } from '@privy-io/react-auth';
import { ownsExportWallet } from '../src/ui/walletExportAccount';

test('export requires the exact linked embedded Solana wallet, even for users with multiple wallets', () => {
  const address = 'CaseSensitiveSolanaAddress';
  const wallet = { type: 'wallet', chainType: 'solana', walletClientType: 'privy', address } as const;
  const linked = (...accounts: unknown[]) => accounts as User['linkedAccounts'];
  assert.equal(ownsExportWallet(linked({ ...wallet, address: 'OtherWallet' }, wallet), address), true);
  assert.equal(ownsExportWallet(linked(wallet), address.toLowerCase()), false);
  assert.equal(ownsExportWallet(linked({ ...wallet, walletClientType: 'phantom' }), address), false);
  assert.equal(ownsExportWallet(linked({ ...wallet, chainType: 'ethereum' }), address), false);
  assert.equal(ownsExportWallet(undefined, address), false);
});
