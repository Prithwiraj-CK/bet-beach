import {resortBarState} from './resortBarState';
import type { AdminGrabState, CharacterPlacement, Resident, ZoneId } from '@afterlife/shared';
import { placedCharacterBoxes,RESORT_BAR } from '@afterlife/shared';
import { useUI } from './store';

const poses=new Map<number,CharacterPlacement>();
export function characterPlacement(id:number) {return poses.get(id);}
export function characterPosition(person:Pick<Resident,'id'|'x'|'z'|'ry'>) {return poses.get(person.id)??(person.id===RESORT_BAR.bartenderId?resortBarState.staff:undefined)??person;}
export function characterBoxes(zone:ZoneId) {return placedCharacterBoxes(zone,[...poses.values()]);}
export function receiveCharacterPlacements(state?:AdminGrabState) {
  poses.clear();for(const p of state?.placements??[])poses.set(p.id,p);
  const ids=[...poses.keys()];if(ids.join(',')!==useUI.getState().placedCharacterIds.join(','))useUI.setState({placedCharacterIds:ids});
  const next=state?.grab??null,old=useUI.getState().adminGrab;
  if(old?.owner!==next?.owner||old?.target!==next?.target||old?.zone!==next?.zone)
    useUI.setState({adminGrab:next});
}
