import type { Appearance } from './appearance';
import {RESORT_BAR} from './resortBar';
import type { ZoneId } from './zones';

export interface Resident {
  /** Fitted canonical avatar asset; rendered by the existing resident animation rig. */
  rigAsset?: string;
  id: number;
  name: string;
  appearance: Appearance;
  x: number;
  z: number;
  ry: number;
  uniform?: 'bartender';
}

const resortBartenders:readonly Resident[]=[{
 id:RESORT_BAR.bartenderId,name:'Lagoon bartender',...RESORT_BAR.home,uniform:'bartender',rigAsset:'bartender-woman',
 appearance:{body:'female',height:1,build:.4,skin:'#b97c56',hairStyle:'short',hairColor:'#1d1a18',top:'longsleeve',topColor:'#e8e1cf',bottomColor:'#092d29',shoeColor:'#1d1d1f'},
}];

export function residentsIn(_zone: ZoneId): readonly Resident[] {
  return resortBartenders;
}

export function findResident(zone: ZoneId, id: number): Resident | undefined {
  return residentsIn(zone).find((person) => person.id === id);
}
