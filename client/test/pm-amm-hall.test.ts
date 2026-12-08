import assert from 'node:assert/strict';
import test from 'node:test';
import { PM_AMM_HALL, PM_AMM_HALL_NAME, RESORT_ROOMS, RESORT_PLACES, inPmAmmHall, resortArea, zoneGeometry, resolveCircle, PLAYER_RADIUS } from '@afterlife/shared';

test('pm-AMM has its own mapped venue outside the two Jupiter halls and pools', () => {
  const hall=RESORT_ROOMS.find(r=>r.name===PM_AMM_HALL_NAME)!;
  assert.ok(hall);
  assert.ok(RESORT_PLACES.some(p=>p.name===hall.name));
  assert.equal(resortArea(0,-80),PM_AMM_HALL_NAME);
  assert.equal(inPmAmmHall(0,-25),false,'old bar location is outside');
  for(const other of RESORT_ROOMS.filter(r=>r!==hall)) assert.ok(hall.box.maxZ<other.box.minZ);
});

test('the shared server/client collision plan allows the approach and entrance but blocks walls', () => {
  const walls=zoneGeometry('sol-resort').collision;
  // Approach around the west side of the infinity pool, turn behind it and enter the hall.
  const points:[[number,number], ...[number,number][]]=[[-21,-43],[-21,-61],[0,-61],[0,-67],[0,-70],[0,-83]];
  for(let i=1;i<points.length;i++) {
    const [x0,z0]=points[i-1],[x1,z1]=points[i];
    const steps=Math.ceil(Math.hypot(x1-x0,z1-z0)/.1);
    for(let k=0;k<=steps;k++) {
      const x=x0+(x1-x0)*k/steps,z=z0+(z1-z0)*k/steps;
      const out=resolveCircle(x,z,PLAYER_RADIUS,walls);
      assert.ok(Math.hypot(out.x-x,out.z-z)<.001,`clear route at ${x},${z}`);
    }
  }
  for(const [x,z] of [[PM_AMM_HALL.minX,-78],[PM_AMM_HALL.maxX,-78],[10,PM_AMM_HALL.maxZ],[0,PM_AMM_HALL.minZ]]) {
    const out=resolveCircle(x,z,PLAYER_RADIUS,walls);
    assert.ok(Math.hypot(out.x-x,out.z-z)>.1,'wall must be solid');
  }
});
