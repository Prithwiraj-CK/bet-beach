import * as THREE from 'three';
import type { Appearance } from '@afterlife/shared';

/** Convert authoring masks to visible tints. Re-exported opaque NPCs carry RGB masks;
 * original customizable players also carry the shorts weight in alpha. */
export function playerColourWeights(mask: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, appearance: Appearance) {
  const colors = new Float32Array(mask.count * 3);
  const palette = [
    [appearance.skin, '#eac0a1'], [appearance.hairColor, '#50382b'],
    [appearance.topColor, '#a59f98'], [appearance.bottomColor, '#35383d'],
  ].map(([swatch, reference]) => {
    const color = new THREE.Color(swatch);
    const base = new THREE.Color(reference);
    return [color.r / base.r, color.g / base.g, color.b / base.b];
  });
  for (let index = 0; index < mask.count; index++) {
    const skin = mask.getX(index), hair = mask.getY(index), top = mask.getZ(index), shorts = mask.itemSize === 4 ? mask.getW(index) : 0;
    const total = Math.max(1, skin + hair + top + shorts);
    const neutral = Math.max(0, 1 - skin - hair - top - shorts);
    for (let channel = 0; channel < 3; channel++) {
      colors[index * 3 + channel] = (neutral + palette[0][channel] * skin + palette[1][channel] * hair +
        palette[2][channel] * top + palette[3][channel] * shorts) / total;
    }
  }
  return colors;
}
