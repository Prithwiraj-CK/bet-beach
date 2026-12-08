import { useEffect, useMemo, useState } from 'react';
import { IMPORTED_ANIMATIONS,RESORT_BAR } from '@afterlife/shared';
import { game } from '../../net/game';
import { useUI } from '../store';
import { ImportedPlayback, loadImportedClip } from './importedPlayback';
import type { Rig } from './rig';

export function useImportedPlayback(rig:Rig,id:number,isLocal:boolean){
  const bar=useUI(s=>s.resortInteraction);
  const state=bar?.stage==='active'&&bar.importedPair&&(id===RESORT_BAR.bartenderId||id===bar.customer)?{resident:RESORT_BAR.bartenderId,customer:bar.customer,importedPair:bar.importedPair,startedTick:bar.startedTick}:undefined;
  const pairId=state?.importedPair, resident=state?.resident, customer=state?.customer;
  const clipId=pairId?(()=>{
    const pair=IMPORTED_ANIMATIONS.pairs.find(p=>p.id===pairId && p.status==='verified');
    return pair?(resident===id?pair.residentClip:pair.playerClip):undefined;
  })():undefined;
  const [readyPair,setReadyPair]=useState<string>();
  const playback=useMemo(()=>rig.nativeMotion?new ImportedPlayback(rig.nativeMotion):undefined,[rig]);
  useEffect(()=>{
    setReadyPair(undefined);
    if(!pairId || !clipId || !rig.nativeMotion || !playback)return;
    let current=true;
    const spec=IMPORTED_ANIMATIONS.clips.find(c=>c.id===clipId);
    if(!spec)return;
    playback.hold();
    void loadImportedClip(spec,rig.nativeMotion,import.meta.env.BASE_URL).then(clip=>{
      if(current){playback.start(clip);setReadyPair(pairId);}
    }).catch(()=>{
      if(!current)return;
      // Freeze until the cancellation snapshot, so a failed import is never
      // represented by the unrelated procedural cuddle.
      if((isLocal || customer===useUI.getState().myId) && resident!==undefined){
        game.importedAnimationFailed(resident,pairId);
        useUI.getState().toast('Animation could not load. Interaction cancelled.');
      }
    });
    return ()=>{current=false;playback.stop();};
  },[pairId,clipId,playback,rig,isLocal,resident,customer]);
  return {playback,requested:!!pairId,ready:!!pairId && readyPair===pairId,startedTick:state?.startedTick};
}
