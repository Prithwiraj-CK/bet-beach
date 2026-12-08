import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { clipCamera } from '../src/game/cameraCollision';

test('resort seated orbit clears low furniture while suite walls still stop it', () => {
  const seated = new Vector3(21, 1.55, 2);
  const orbit = new Vector3(25, 3.5, 6);
  clipCamera(seated, orbit);
  assert.deepEqual(orbit.toArray(), [25, 3.5, 6]);
  // Inside the grand suite, looking out through its south wall.
  const inside = new Vector3(-36, 1.55, 0);
  const throughWall = new Vector3(-36, 2, 12);
  clipCamera(inside, throughWall);
  assert.ok(throughWall.z > 0 && throughWall.z < 6.75, String(throughWall.z));
  // The suite's walls are taller than the old villas'.
  const high = new Vector3(-36, 6.2, 12);
  clipCamera(new Vector3(-36, 5.8, 0), high);
  assert.ok(high.z < 6.75, String(high.z));
});

test('custom bar camera stops at the rear wall and canopy but clears the low counter',()=>{
 const front=new Vector3(3.5,1.55,-26.3),acrossCounter=new Vector3(3.5,2,-30);clipCamera(front,acrossCounter);assert.deepEqual(acrossCounter.toArray(),[3.5,2,-30]);
 const staff=new Vector3(2,1.55,-30),behindWall=new Vector3(2,2,-37);clipCamera(staff,behindWall);assert.ok(behindWall.z> -34.55);
 const aboveRoof=new Vector3(2,5,-30);clipCamera(staff,aboveRoof);assert.ok(aboveRoof.y<3.72);
});

test('the resort camera stays under a pavilion roof instead of rising through it', () => {
  const underReception = new Vector3(0, 1.55, 32);
  const high = new Vector3(0, 8.5, 38);
  clipCamera(underReception, high);
  assert.ok(high.y < 6.7 - .3, String(high.y));

  const openAir = new Vector3(0, 1.55, 10);
  const above = new Vector3(0, 6, 13);
  clipCamera(openAir, above);
  assert.equal(above.y, 6);
});

test('looking back from the reception eave keeps the camera below the roof line', () => {
  const player = new Vector3(0, 1.55, 45.3);
  const behindAndAbove = new Vector3(0, 8.6, 48.4);
  clipCamera(player, behindAndAbove);
  assert.ok(behindAndAbove.y < 6.35, String(behindAndAbove.y));
});
