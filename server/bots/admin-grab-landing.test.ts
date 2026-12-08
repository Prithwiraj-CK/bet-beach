import test from 'node:test';
import assert from 'node:assert/strict';
import {placedCharacterBoxes,zoneGeometry,resolveCircle,inResortPool} from '@afterlife/shared';
import {grabLanding} from '../nakama/src/grabLanding';
test('grab placement stays clear of walls, pools and the carrier',()=>{
  for(const owner of [{x:0,z:46,ry:0},{x:3.5,z:-26.3,ry:Math.PI},{x:-17,z:-10,ry:Math.PI/2}]) {
    const spot=grabLanding({...owner,zone:'sol-resort'},[],.36);assert.ok(spot);
    const clear=resolveCircle(spot.x,spot.z,.36,zoneGeometry('sol-resort').collision);
    assert.ok(Math.hypot(clear.x-spot.x,clear.z-spot.z)<.001);
    assert.ok(Math.hypot(owner.x-spot.x,owner.z-spot.z)>.36+.32);
    assert.equal(inResortPool('sol-resort',spot.x,spot.z),false);
  }
});
test('moved collision follows the actor and excludes held bodies',()=>{
  const p={id:-33,zone:'sol-resort' as const,x:8,z:6,ry:0,level:0};
  assert.ok(placedCharacterBoxes(p.zone,[p]).some(b=>b.minX<8&&b.maxX>8));
  assert.equal(placedCharacterBoxes(p.zone,[{...p,heldBy:1}]).length,0);
  assert.equal(placedCharacterBoxes(p.zone,[p],p.id).length,0);
});
