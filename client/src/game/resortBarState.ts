import type {ResortBarSnapshot} from '@afterlife/shared';
import {useUI} from './store';
export let resortBarState:ResortBarSnapshot={held:{},servingUntil:0};
/** Animation reads this directly; React only receives meaningful local hand changes. */
export function receiveResortBar(value?:ResortBarSnapshot){
 resortBarState=value??{held:{},servingUntil:0};
 const next=resortBarState.staff?.interaction??null,old=useUI.getState().resortInteraction;
 if(next?.customer!==old?.customer||next?.kind!==old?.kind||next?.stage!==old?.stage||next?.startedTick!==old?.startedTick||next?.importedPair!==old?.importedPair)useUI.setState({resortInteraction:next});
 const held=resortBarState.held[useUI.getState().myId]??null;
 if(JSON.stringify(held)!==JSON.stringify(useUI.getState().refreshment))useUI.setState({refreshment:held});
}
