import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Connection } from '@solana/web3.js';
import { guardStatusChecks } from '../src/rpc.js';

/**
 * An RPC that answers every status question with 429, as devnet did. The signature subscription is faked on the
 * connection itself: a real socket makes web3.js keep timers that can leave the test process running.
 */
async function rateLimited(notifyAfterMs: number) {
  let asked = 0;
  const http = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d)).on('end', () => {
      const { id, method } = JSON.parse(body);
      if (method === 'getSignatureStatuses') {
        asked++;
        res.writeHead(429, 'Too Many Requests', { connection: 'close' });
        return res.end('{"jsonrpc":"2.0","error":{"code":429,"message":"Connection rate limits exceeded"}}');
      }
      res.writeHead(200, { 'content-type': 'application/json', connection: 'close' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result: 1 }));
    });
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const connection = new Connection(`http://127.0.0.1:${(http.address() as AddressInfo).port}`, { commitment: 'confirmed', disableRetryOnRateLimit: true });
  const fake = connection as any;
  fake.onSignature = (_signature: string, confirmed: (result: unknown, context: unknown) => void) => {
    setTimeout(() => confirmed({ err: null }, { slot: 1 }), notifyAfterMs);
    return 7;
  };
  fake._onSubscriptionStateChange = (_id: number, changed: (state: string) => void) => {
    setImmediate(() => changed('subscribed'));
    return () => {};
  };
  fake.removeSignatureListener = async () => {};
  return { connection, asked: () => asked, close: () => { http.closeAllConnections(); http.close(); } };
}

// Without the guard this test fails: the 429 inside web3.js is an unhandled rejection.
test('a rate-limited status check while confirming does not crash the service', { timeout: 20_000 }, async () => {
  const rpc = await rateLimited(500);
  try {
    guardStatusChecks(rpc.connection, [10, 10]);
    const done = await rpc.connection.confirmTransaction({ signature: '1'.repeat(64), blockhash: '1'.repeat(32), lastValidBlockHeight: 1000 }, 'confirmed');
    assert.equal(done.value.err, null);
    assert.equal(rpc.asked(), 3);
  } finally {
    rpc.close();
  }
});

test('a status that cannot be read is "nothing yet", never "confirmed"', { timeout: 20_000 }, async () => {
  const rpc = await rateLimited(500);
  try {
    guardStatusChecks(rpc.connection, []);
    assert.equal((await rpc.connection.getSignatureStatus('1'.repeat(64))).value, null);
  } finally {
    rpc.close();
  }
});
