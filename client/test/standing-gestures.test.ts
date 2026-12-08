import assert from 'node:assert/strict';
import test from 'node:test';
import { AnimationClip, QuaternionKeyframeTrack, VectorKeyframeTrack } from 'three';
import { Anim } from '@afterlife/shared';
import { ANIM_LOOPS, clips, withPlantedStance } from '../src/game/avatar/clips';
import motionLibrary from '../src/game/avatar/motionLibrary.json';

test('smoking, drinking and blowing a kiss keep the authored idle hips and legs planted', () => {
  const pose = motionLibrary.idle;
  const lowerBody = Object.entries(pose.rotations).filter(([name]) => name === 'hips' || /(?:Leg|Foot)$/.test(name));
  const standing = new AnimationClip('idle', pose.times.at(-1), [
    new VectorKeyframeTrack('hips.position', pose.times, pose.positions),
    ...lowerBody.map(([name, values]) => new QuaternionKeyframeTrack(name + '.quaternion', pose.times, values)),
  ]);
  assert.equal(lowerBody.length, 7);
  for (const anim of [Anim.Smoke, Anim.BlowKiss, Anim.Drink] as const) {
    const original = clips()[anim];
    const gesture = withPlantedStance(original, standing);
    assert.equal(ANIM_LOOPS[anim], false);
    assert.equal(gesture.duration, original.duration);
    for (const track of standing.tracks) {
      const fixed = gesture.tracks.find(({ name }) => name === track.name);
      assert.deepEqual(fixed?.times, new Float32Array([0]));
      assert.deepEqual(fixed?.values, track.values.slice(0, track.getValueSize()));
    }
    const hand = gesture.tracks.find(({ name }) => name === 'rightHand.quaternion');
    assert.ok(hand && hand.times.length > 2 && hand.values.some((value, index) => value !== hand.values[index % 4]));
  }
});
