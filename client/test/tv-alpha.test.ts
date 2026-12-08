import test from 'node:test';
import assert from 'node:assert/strict';
import {createTVAlphaPasses} from '../src/game/TVAlpha';

test('effects retain the actual scene coverage target across resize without cloning its GPU texture',()=>{
 const {coverage,restore}=createTVAlphaPasses();
 assert.equal(coverage.enabled,false);assert.equal(restore.enabled,false);
 assert.equal(restore.uniforms.tCoverage.value,coverage.renderTarget.texture);
 coverage.setSize(1280,720);
 assert.equal(coverage.renderTarget.width,1280);assert.equal(coverage.renderTarget.height,720);
 assert.equal(coverage.renderTarget.depthBuffer,false);
 assert.equal(restore.uniforms.tCoverage.value,coverage.renderTarget.texture);
 coverage.dispose();restore.dispose();
});
