import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareJoin } from '../src/net/prepareJoin';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

test('socket and lookup start together; joining waits for both, regardless of completion order', async () => {
  for (const socketFirst of [false, true]) {
    const socket = deferred<void>(), lookup = deferred<string>();
    const started: string[] = []; let finished = false, closed = 0;
    const result = prepareJoin(() => { started.push('socket'); return socket.promise; },
      () => { started.push('lookup'); return lookup.promise; }, () => closed++, () => false);
    void result.then(() => { finished = true; });
    await Promise.resolve(); assert.deepEqual(started, ['socket', 'lookup']);
    if (socketFirst) socket.resolve(); else lookup.resolve('match');
    await Promise.resolve(); assert.equal(finished, false);
    if (socketFirst) lookup.resolve('match'); else socket.resolve();
    assert.equal(await result, 'match'); assert.equal(closed, 0);
  }
});

test('cancelled joins never publish a late instance and close their connected socket', async () => {
  const socket = deferred<void>(), lookup = deferred<string>(); let stale = false, closed = 0;
  const result = prepareJoin(() => socket.promise, () => lookup.promise, () => closed++, () => stale);
  socket.resolve(); stale = true; lookup.resolve('late match');
  assert.equal(await result, null); assert.equal(closed, 1);
});

test('a failed lookup still closes a socket that finishes connecting later', async () => {
  const socket = deferred<void>(), lookup = deferred<string>(); let closed = 0;
  const result = prepareJoin(() => socket.promise, () => lookup.promise, () => closed++, () => false);
  const rejection = assert.rejects(result, /lookup failed/);
  lookup.reject(Error('lookup failed')); await Promise.resolve(); assert.equal(closed, 0);
  socket.resolve(); await rejection; assert.equal(closed, 1);
});
