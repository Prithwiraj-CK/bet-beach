import * as T from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import type {BarShape} from './lagoonBarDesign';
function lathe(profile:number[][],segments:number){return new T.LatheGeometry(profile.map(([x,y])=>new T.Vector2(x,y)),segments);}
export function barGeometries(reduced:boolean):Record<BarShape,T.BufferGeometry>{
 return {
  box:new T.BoxGeometry(1,1,1),cylinder:new T.CylinderGeometry(1,1,1,reduced?8:12),sphere:new T.SphereGeometry(1,reduced?8:12,reduced?5:8),
  bottle:lathe([[0,0],[.06,0],[.077,.025],[.077,.24],[.04,.29],[.025,.32],[.025,.4],[0,.4]],reduced?6:12),
  glass:lathe([[0,0],[.075,0],[.075,.015],[.012,.025],[.012,.13],[.07,.19],[.082,.26],[.075,.26],[.06,.195],[0,.14]],reduced?8:12),
  cup:lathe([[0,0],[.055,0],[.072,.025],[.078,.14],[.066,.14],[.059,.03],[0,.025]],reduced?8:12),
  handle:new T.TorusGeometry(.043,.012,reduced?5:8,reduced?8:12),
  seat:new T.CylinderGeometry(.35,.35,.17,reduced?8:16),
  back:reduced?new T.BoxGeometry(.7,.42,.12):new RoundedBoxGeometry(.7,.42,.12,2,.055),
  top:new RoundedBoxGeometry(12.25,.18,1.64,reduced?1:3,.06),
  rearTop:new RoundedBoxGeometry(13.15,.15,1.12,reduced?1:2,.045),
  shade:new T.CylinderGeometry(.12,.33,.22,reduced?8:16),
 };
}
