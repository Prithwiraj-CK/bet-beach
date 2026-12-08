import { PrivyClient } from '@privy-io/node';
import type { TradingConfig } from './config.js';

/** What the trading service needs from Privy. Tests use a fake with a local key. */
export interface WalletProvider {
  /** Checks a Privy login token from the player's browser and returns the Privy user it belongs to. */
  verifyAccessToken(token: string): Promise<{ privyUserId: string }>;
  /** Whether this Privy user has proved an email address (by code, or through Google or Apple). */
  hasEmail(privyUserId: string): Promise<boolean>;
  /** Creates the player's Solana wallet: owned by their Privy user, with this server as a policy-limited extra signer. */
  createWallet(privyUserId: string, idempotencyKey: string): Promise<{ walletId: string; address: string }>;
  /** Signs a serialized transaction (base64) with the server's authorization key and returns the signed bytes (base64). */
  signTransaction(walletId: string, transactionBase64: string): Promise<string>;
  resolverWallet?(): Promise<{walletId:string;address:string}>;
}

export class PrivyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PrivyError';
  }
}

/**
 * Wraps @privy-io/node like the Valhalla bot's PrivyService. Error messages from Privy are reduced to
 * a short reason so no request detail or key material can reach logs or players.
 */
export class PrivyWallets implements WalletProvider {
  private client: PrivyClient | null = null;
  private clientKey = '';
  constructor(private readonly config: () => TradingConfig) {}

  private privy(): PrivyClient {
    const c = this.config();
    if (!c.privyAppId || !c.privyAppSecret) throw new PrivyError('Privy is not set up on this server yet.');
    const key = c.privyAppId + ':' + c.privyAppSecret.length;
    if (!this.client || key !== this.clientKey) {
      this.client = new PrivyClient({ appId: c.privyAppId, appSecret: c.privyAppSecret });
      this.clientKey = key;
    }
    return this.client;
  }

  async verifyAccessToken(token: string) {
    if (typeof token !== 'string' || token.length < 20 || token.length > 4096) throw new PrivyError('Sign in with Privy again.');
    try {
      const claims = await this.privy().utils().auth().verifyAccessToken(token);
      if (claims.app_id !== this.config().privyAppId) throw new Error('app');
      return { privyUserId: claims.user_id };
    } catch {
      throw new PrivyError('Your Privy sign-in has expired. Sign in with Privy again.');
    }
  }

  async hasEmail(privyUserId: string) {
    try {
      const user = await this.privy().users()._get(privyUserId);
      return user.linked_accounts.some((a) => a.type === 'email' || a.type === 'google_oauth' || a.type === 'apple_oauth');
    } catch (e) {
      throw new PrivyError('Privy could not confirm your email' + shortReason(e));
    }
  }

  async createWallet(privyUserId: string, idempotencyKey: string) {
    const c = this.config();
    if (!c.privySignerId || !c.privyPolicyId) throw new PrivyError('Privy signer or policy is not set up on this server yet.');
    try {
      const wallet = await this.privy().wallets().create({
        chain_type: 'solana',
        owner: { user_id: privyUserId },
        additional_signers: [{ signer_id: c.privySignerId, override_policy_ids: [c.privyPolicyId] }],
        idempotency_key: idempotencyKey,
      } as any);
      return { walletId: wallet.id, address: wallet.address };
    } catch (e) {
      throw new PrivyError('Privy could not create the wallet' + shortReason(e));
    }
  }

  /** App-owned resolution authority; never receives stakes or needs a funded fee balance. */
  async resolverWallet() {
    const c=this.config(),externalId='soldecgame-pm-resolver-v1';
    let w:any;
    try { w=await this.privy().wallets().get('ext_wal_'+externalId); }
    catch(e) {
      if((e as any)?.status!==404) throw new PrivyError('Could not read the pm-AMM resolver wallet'+shortReason(e));
      try { w=await this.privy().wallets().create({chain_type:'solana',owner_id:c.privySignerId,policy_ids:[c.privyPolicyId],external_id:externalId} as any); }
      catch(e) {throw new PrivyError('Could not create the pm-AMM resolver wallet'+shortReason(e));}
    }
    if(w.owner_id!==c.privySignerId || !w.policy_ids?.includes(c.privyPolicyId)) throw new PrivyError('The pm-AMM resolver wallet has unexpected ownership or policy.');
    return {walletId:w.id,address:w.address};
  }

  async signTransaction(walletId: string, transactionBase64: string) {
    const c = this.config();
    if (!c.privySignerPrivateKey) throw new PrivyError('Privy authorization key is not set up on this server yet.');
    try {
      const result: any = await this.privy().wallets().solana().signTransaction(walletId, {
        transaction: transactionBase64,
        authorization_context: { authorization_private_keys: [c.privySignerPrivateKey] },
      } as any);
      if (!result?.signed_transaction) throw new Error('no signed transaction returned');
      return result.signed_transaction as string;
    } catch (e) {
      throw new PrivyError('Privy refused to sign' + shortReason(e));
    }
  }
}

function shortReason(e: unknown): string {
  const status = (e as any)?.status;
  if (status === 401 || status === 403) return ' (permission denied: check the policy and authorization key).';
  if (status === 429) return ' (rate limited, try again shortly).';
  return typeof status === 'number' ? ` (HTTP ${status}).` : '.';
}
