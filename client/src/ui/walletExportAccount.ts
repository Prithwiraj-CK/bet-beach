import type { User } from '@privy-io/react-auth';

/** Only the linked Privy Solana wallet for this exact game account can be exported here. */
export function ownsExportWallet(accounts: User['linkedAccounts'] | undefined, address: string): boolean {
  return !!accounts?.some(account =>
    account.type === 'wallet' && account.chainType === 'solana' &&
    account.walletClientType === 'privy' && account.address === address
  );
}
