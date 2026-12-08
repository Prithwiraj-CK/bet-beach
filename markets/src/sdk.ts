import { createRequire } from 'node:module';
import type * as Sdk from '@pm-amm/sdk';
import type * as SdkMath from '@pm-amm/sdk/math';

/**
 * The pm-AMM SDK depends on Anchor, which is CommonJS: its ESM build fails under plain Node, so it
 * is loaded through `require` (as pm-AMM's own guide advises). Types still come from the package.
 */
const require = createRequire(import.meta.url);
const sdk = require('@pm-amm/sdk') as typeof Sdk;
export const math = require('@pm-amm/sdk/math') as typeof SdkMath;
const anchor = require('@anchor-lang/core') as typeof import('@anchor-lang/core');

export const { PmAmmClient } = sdk;
export const { AnchorProvider, Wallet, BN } = anchor;
export type PmAmmClient = Sdk.PmAmmClient;
export type MarketAccount = Sdk.MarketAccount;
export type BetVaultAccount = Sdk.BetVaultAccount;
export type BetPositionAccount = Sdk.BetPositionAccount;
export type SwapDirection = Sdk.SwapDirection;
export type Side = Sdk.Side;
export type LpPositionAccount = Sdk.LpPositionAccount;
