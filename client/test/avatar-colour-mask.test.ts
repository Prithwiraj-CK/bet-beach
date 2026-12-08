import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferAttribute, Color } from 'three';
import { randomAppearance } from '@afterlife/shared';
import { playerColourWeights } from '../src/game/avatar/tintPlayer';

test('opaque NPC RGB masks produce skin colour instead of exposing red authoring weights',()=>{
  const appearance={...randomAppearance(),skin:'#b97c56'};
  const rgb=playerColourWeights(new BufferAttribute(new Float32Array([1,0,0]),3),appearance);
  const rgba=playerColourWeights(new BufferAttribute(new Float32Array([1,0,0,0]),4),appearance);
  assert.deepEqual(rgb,rgba);
  const base=new Color('#eac0a1'),wanted=new Color(appearance.skin);
  const visible=[base.r,base.g,base.b].map((c,i)=>c*rgb[i]);
  for(const [i,c] of [wanted.r,wanted.g,wanted.b].entries()) assert.ok(Math.abs(visible[i]-c)<1e-6);
});
test('the alpha channel still tints existing player shorts',()=>{
  const appearance={...randomAppearance(),bottomColor:'#7b5ea7'};
  const rgba=playerColourWeights(new BufferAttribute(new Float32Array([0,0,0,1]),4),appearance);
  const base=new Color('#35383d'),wanted=new Color(appearance.bottomColor);
  for(const [i,c] of [base.r,base.g,base.b].entries()) assert.ok(Math.abs(c*rgba[i]-[wanted.r,wanted.g,wanted.b][i])<1e-6);
});
