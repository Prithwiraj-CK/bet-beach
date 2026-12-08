import test from 'node:test';
import assert from 'node:assert/strict';
import { RESORT_BAR } from '@afterlife/shared';
import { nearbyAdminCharacters } from '../src/game/adminCharacterSelection';

test('the owner can pick the bartender from nearby, using moved coordinates',()=>{
  const id=RESORT_BAR.bartenderId, home=RESORT_BAR.home;
  assert.deepEqual(nearbyAdminCharacters('sol-resort',home,()=>undefined).map(p=>p.id),[id]);
  assert.equal(nearbyAdminCharacters('sol-resort',{x:home.x+13,z:home.z},()=>undefined).length,0);
  const moved={id,zone:'sol-resort' as const,x:home.x+10,z:home.z,ry:0,level:0};
  assert.equal(nearbyAdminCharacters('sol-resort',home,()=>moved)[0].distance,10);
});
