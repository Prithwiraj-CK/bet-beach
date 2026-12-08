import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTVControl } from '@afterlife/shared';
import { cleanText } from '../nakama/src/moderation';

test('the lounge TV remote ignores empty, non-object and array messages instead of throwing (a throw ended the whole match)', () => {
  for (const value of [null, undefined, 0, 5, 'x', true, [], [1, 2]]) assert.equal(parseTVControl(value as never), undefined);
  assert.equal(parseTVControl({ action: 'tv', revision: 0, operation: 'play' })?.operation, 'play');
});

test('player text loses control characters and broken emoji halves, and keeps real text, emoji and accents', () => {
  assert.equal(cleanText('nul\u0000inside'), 'nulinside');
  assert.equal(cleanText('\u0000\u0007'), '');
  assert.equal(cleanText('bell\u0007 and del\u007f and c1\u0085'), 'bell and del and c1');
  assert.equal(cleanText('half \ud83d emoji'), 'half  emoji');
  assert.equal(cleanText('lone low \ude00 half'), 'lone low  half');
  assert.equal(cleanText('hello 😀 café — ok'), 'hello 😀 café — ok');
  assert.equal(cleanText('tab\tnew\nline'), 'tab\tnew\nline');
});
