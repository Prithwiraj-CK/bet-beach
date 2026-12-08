import assert from 'node:assert/strict';
import { test } from 'node:test';
import { liveBitcoinRound, toEvent } from '../src/jupiter';

const close = 1_800_000_900;
const event = (title: string, ends: number, tags = ['15m']) => toEvent({
  eventId: 'POLY-' + ends + title.slice(0, 3), metadata: { title }, tags,
  markets: ['Up', 'Down'].map((side, i) => ({ marketId: `POLY-${ends}-${i}`, title: side, status: 'open', closeTime: ends, pricing: { buyYesPriceUsd: 500_000 } })),
})!;

test('a live 15-minute Bitcoin round stands in when Jupiter schedules none of its own', () => {
  const events = [event('Ethereum Up or Down - 1:00PM', close), event('Bitcoin Up or Down - 1:15PM', close + 900), event('Bitcoin Up or Down - 1:00PM', close)];
  const round = liveBitcoinRound(events, (close - 100) * 1000)!;
  assert.equal(round.title, 'Bitcoin Up or Down - 1:00PM', 'the round that ends first');
  assert.equal(round.closeTime - round.openTime, 15 * 60_000);
  assert.deepEqual([round.up?.title, round.down?.title], ['Up', 'Down']);
});

test('finished rounds, other lengths and other coins are never offered as the Bitcoin round', () => {
  const now = (close + 1) * 1000;
  assert.equal(liveBitcoinRound([event('Bitcoin Up or Down - 1:00PM', close), event('Bitcoin Up or Down - 5m', close + 300, ['5m']), event('Solana Up or Down - 1:15PM', close + 900)], now), null);
});
