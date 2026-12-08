import type { Connection } from '@solana/web3.js';

/**
 * web3.js confirms a transaction partly by asking once for its status, inside a promise nobody waits on. If that
 * request fails (a rate-limited RPC answers 429), the rejection is unhandled and Node stops the whole service.
 *
 * With this, the question is tried a few more times and then answered "nothing yet". Confirmation carries on by its
 * other routes (the subscription, and the block height running out), so a failure never reads as success.
 */
export function guardStatusChecks(connection: Connection, waitsMs: readonly number[] = [1000, 3000]): Connection {
  const ask = connection.getSignatureStatus.bind(connection);
  connection.getSignatureStatus = async (signature, config) => {
    for (let tried = 0; ; tried++) {
      try {
        return await ask(signature, config);
      } catch (e) {
        if (tried >= waitsMs.length) {
          // Only the error type: an RPC message can carry the address with its API key.
          console.warn(`[rpc] a transaction status check failed (${(e as Error).name || 'Error'})`);
          return { context: { slot: 0 }, value: null };
        }
        await new Promise((resolve) => setTimeout(resolve, waitsMs[tried]));
      }
    }
  };
  return connection;
}
