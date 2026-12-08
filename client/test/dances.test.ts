import assert from 'node:assert/strict';
import test from 'node:test';
import { AnimationMixer, Vector3 } from 'three';
import { Anim, randomAppearance } from '@afterlife/shared';
import { buildRig } from '../src/game/avatar/rig';
import { clips } from '../src/game/avatar/clips';
import { applyDanceContacts } from '../src/game/avatar/danceContacts';

test('dance loops close without a pose jump and keep contacts anchored', () => {
  for (const anim of [Anim.Twerk, Anim.BarDance]) {
    const clip = clips()[anim];
    for (const track of clip.tracks) {
      const size = track.getValueSize();
      for (let i = 0; i < size; i++) assert.ok(Math.abs(track.values[i] - track.values[track.values.length - size + i]) < 1e-5, track.name);
    }
    const rig = buildRig({ ...randomAppearance(), body: 'female', height: 1, build: .35 });
    const x = 1.2, z = -4.4;
    rig.root.position.set(x, 0, z);const mixer = new AnimationMixer(rig.root);mixer.clipAction(clip).play();
    for (let t = 0; t < clip.duration; t += .2) {
      mixer.setTime(t);applyDanceContacts(rig, anim, x, 0, z, 0, t);
      rig.root.updateMatrixWorld(true);
      for (const [side, sign] of [['left', 1], ['right', -1]] as const) {
        const foot = rig.bones[`${side}Foot`].getWorldPosition(new Vector3());
        assert.ok(Math.abs(foot.y - .095) < .002, `foot height ${foot.y}`);
        assert.ok(Math.abs(foot.z - z) < .002, `foot slide ${foot.z - z}`);
        assert.ok(Math.abs(foot.x - x - sign * (anim === Anim.Twerk ? .18 : .13)) < .002);

      }
    }
    rig.dispose();
  }
});
