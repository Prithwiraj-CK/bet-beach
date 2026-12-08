import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Session } from '@heroiclabs/nakama-js';

const kept = new Map<string, string>([['afterlife.account.mode', 'real']]);
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } });
const { useUI } = await import('../src/game/store');
const { isReal, useAccountMode } = await import('../src/net/accountMode');
const enter = (username: string | null) => useUI.getState().set({ session: username ? ({ username } as Session) : null });
const now = () => { const { mode, signInFirst } = useAccountMode.getState(); return { mode, signInFirst }; };

test('a guest on a browser that last used real money plays with demo money, and the saved choice stays', () => {
  assert.equal(isReal(), true);
  enter('guest_ab12cd');
  assert.equal(isReal(), false);
  assert.equal(kept.get('afterlife.account.mode'), 'real');
});

test('a guest who picks real money stays on demo money and is asked to sign in', () => {
  useAccountMode.getState().choose('real');
  assert.deepEqual(now(), { mode: 'demo', signInFirst: true });
  useAccountMode.getState().choose('demo');
  assert.deepEqual(now(), { mode: 'demo', signInFirst: false });
});

test('signing in with email clears the question and never switches to real money by itself', () => {
  useAccountMode.getState().choose('real');
  enter(null);
  enter('lisa');
  assert.deepEqual(now(), { mode: 'demo', signInFirst: false });
  useAccountMode.getState().choose('real');
  assert.deepEqual(now(), { mode: 'real', signInFirst: false });
});
