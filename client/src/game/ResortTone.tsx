import {useEffect} from 'react';
import {useFrame,useThree} from '@react-three/fiber';
import * as T from 'three';

/** The island's tone curve: gentler highlights and open shade. The default
 * curve made sunlit stone glare against near-black eaves. Reinhard is also the
 * cheapest per pixel; AgX looked similar but cost about 5% of the frame. */
export const RESORT_TONE={mapping:T.ReinhardToneMapping,exposure:1.9} as const;

export function ResortTone(){
 const gl=useThree(s=>s.gl);
 // The canvas puts its own curve back whenever it is reconfigured, so hold ours.
 useFrame(()=>{if(gl.toneMapping!==RESORT_TONE.mapping)gl.toneMapping=RESORT_TONE.mapping;gl.toneMappingExposure=RESORT_TONE.exposure;},-.95);
 useEffect(()=>{const mapping=gl.toneMapping===RESORT_TONE.mapping?T.ACESFilmicToneMapping:gl.toneMapping;return()=>{gl.toneMapping=mapping;gl.toneMappingExposure=1;};},[gl]);
 return null;
}
