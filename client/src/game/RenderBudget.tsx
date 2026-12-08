import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { deskLimits, newResolutionSample, resolutionLimits, sampleResolution } from './resolutionBudget';
import type { ResolutionProfile } from './resolutionBudget';
import {useUI} from './store';
import {local} from './state';

// Local, opt-in diagnostic for reproducible normal-entry checks. No uploads,
// logging of player data, or ongoing sampling after this 20-second window.
const measure=new URLSearchParams(window.location.search).has('renderStats');

export function RenderBudget({ profile, touch = false }: { profile: ResolutionProfile; touch?: boolean }) {
  const sample = useRef(newResolutionSample());
  // The sharpness to give back when the desk closes; null while none is open.
  const beforeDesk = useRef<number | null>(null);
  const stats=useRef({preset:'',warm:0,seconds:0,frames:[] as number[],next:0,done:false});
  useFrame(({ setDpr, viewport,gl }, dt) => {
    const full = resolutionLimits(profile, touch, window.devicePixelRatio || 1);
    const state = useUI.getState(), desk = state.showTrading || state.showMarkets;
    const limits = desk ? deskLimits(full) : full;
    if (desk !== (beforeDesk.current !== null)) {
      const dpr = desk ? Math.min(viewport.dpr, limits.ceiling) : Math.min(full.ceiling, beforeDesk.current!);
      beforeDesk.current = desk ? viewport.dpr : null;
      sample.current = newResolutionSample();
      if (dpr !== viewport.dpr) setDpr(dpr);
    } else {
      const next = sampleResolution(sample.current, dt, viewport.dpr, limits, document.hidden, state.zone === 'sol-resort' && local.moving);
      if (next !== undefined) setDpr(next);
    }
    if(!measure)return;
    let s=stats.current;
    const preset=gl.domElement.dataset.quality+':'+profile.pixelRatio;
    if(s.preset!==preset)s=stats.current={preset,warm:0,seconds:0,frames:[],next:0,done:false};
    if(s.done)return;
    const ui=useUI.getState();
    if(document.hidden||!ui.sceneReady||!ui.avatarReady||ui.status!=='online'){
      s.warm=s.seconds=s.next=0;s.frames=[];return;
    }
    s.warm+=dt;if(s.warm<5)return;
    s.seconds+=dt;s.frames.push(dt*1000);
    if(s.seconds<s.next&&s.seconds<20)return;
    s.next=s.seconds+.5;s.done=s.seconds>=20;
    const ordered=[...s.frames].sort((a,b)=>a-b);
    gl.domElement.dataset.renderStats=JSON.stringify({scope:'Public gameplay frame intervals after 5s warmup',complete:s.done,quality:gl.domElement.dataset.quality,seconds:s.seconds,frames:ordered.length,
      fps:ordered.length/s.seconds,p95:ordered[Math.floor(ordered.length*.95)],p99:ordered[Math.floor(ordered.length*.99)],max:ordered.at(-1),over50ms:ordered.filter(v=>v>50).length,
      dpr:viewport.dpr,canvas:[gl.domElement.width,gl.domElement.height],at:new Date().toISOString()});
  });
  return null;
}
