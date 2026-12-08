import assert from 'node:assert/strict';
import test from 'node:test';
import { voiceStep, voiceErrorMessage, VoiceSetupTimeout } from '../src/voice/setup';

test('unanswered microphone permission times out and releases a late stream', async () => {
  let grant!: (stream: { stop(): void }) => void;
  let stops = 0;
  const capture = new Promise<{ stop(): void }>((resolve) => { grant = resolve; });
  const setup = voiceStep(capture, 'microphone', new AbortController().signal, (stream) => stream.stop(), 5);
  await assert.rejects(setup, (error: unknown) => error instanceof VoiceSetupTimeout && error.stage === 'microphone');
  grant({ stop() { stops++; } });
  await Promise.resolve();
  assert.equal(stops, 1);
});
test('cancel interrupts an in-flight connection and disposes its late result', async () => {
  const controller = new AbortController();
  let connect!: (room: { close(): void }) => void;
  let closed = 0;
  const setup = voiceStep(new Promise<{ close(): void }>((resolve) => { connect = resolve; }), 'connection', controller.signal, (room) => room.close(), 1000);
  controller.abort();
  await assert.rejects(setup, { name: 'AbortError' });
  connect({ close() { closed++; } });
  await Promise.resolve();
  assert.equal(closed, 1);
});
test('a cancelled attempt cannot prevent the next attempt from completing', async () => {
  const old = new AbortController();
  old.abort();
  await assert.rejects(voiceStep(new Promise(() => {}), 'token', old.signal, undefined, 1000), { name: 'AbortError' });
  assert.equal(await voiceStep(Promise.resolve('ready'), 'token', new AbortController().signal, undefined, 1000), 'ready');
});
test('rejections and permission errors retain useful messages without including SDK tokens', async () => {
  const denied = new DOMException('denied', 'NotAllowedError');
  await assert.rejects(voiceStep(Promise.reject(denied), 'microphone', new AbortController().signal, undefined, 1000), { name: 'NotAllowedError' });
  assert.match(voiceErrorMessage(denied), /permission was blocked/);
  assert.match(voiceErrorMessage(new DOMException('busy', 'NotReadableError')), /could not open the microphone/);
  assert.equal(voiceErrorMessage(new Error('secret-url-and-token')), 'Voice could not connect. Tap Join voice to retry.');
});
