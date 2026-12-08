import test from 'node:test';
import assert from 'node:assert/strict';
import {followPrediction,newFollow} from '../src/game/followPrediction';

/** 20 Hz prediction at 5 m/s, drawn at the given frame times. */
function draw(frames:number[]){
 const follow=newFollow(),speeds:number[]=[];let acc=0,x=0,px=0,shown={x:0,z:0};
 for(const dt of frames){
  acc+=dt;while(acc>=.05){acc-=.05;px=x;x+=.25;}
  const next=followPrediction(follow,shown,{x:px+(x-px)*(acc/.05),z:0},{x:0,z:0},dt);
  speeds.push((next.x-shown.x)/dt);shown=next;
 }
 return speeds.slice(30);
}
test('a steady run is drawn at a steady speed even when frame times vary',()=>{
 const frames=Array.from({length:600},(_,i)=>i%9===4?1/30:i%7===2?1/45:1/60);
 for(const v of draw(frames))assert.ok(Math.abs(v-5)<1e-6,String(v));
});
test('a server correction is eased in, not shown as a jump',()=>{
 const follow=newFollow();let shown={x:0,z:0};
 shown=followPrediction(follow,shown,{x:0,z:0},{x:0,z:0},1/60);
 // The prediction moves back 0.3 m; the picture must not move 0.3 m in one frame.
 const next=followPrediction(follow,shown,{x:-.3,z:0},{x:-.3,z:0},1/60);
 assert.ok(shown.x-next.x<.07);
 shown=next;for(let i=0;i<60;i++)shown=followPrediction(follow,shown,{x:-.3,z:0},{x:0,z:0},1/60);
 assert.ok(Math.abs(shown.x+.3)<.001);
});
test('teleports snap and a hand-over from a server pose starts where it was drawn',()=>{
 const follow=newFollow();
 const start=followPrediction(follow,{x:1,z:0},{x:1.2,z:0},{x:0,z:0},1/60);
 assert.ok(start.x>1&&start.x<1.2);
 const moved=followPrediction(follow,start,{x:41,z:7},{x:39.8,z:7},1/60);
 assert.deepEqual(moved,{x:41,z:7});
});
