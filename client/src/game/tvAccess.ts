import { atResortTV, RESORT_TV_SCREEN } from '@afterlife/shared';

/** DOM video has no WebGL depth buffer: keep the resort picture inside its room,
 * including when the orbit camera crosses a partition while the player stays put. */
export function tvRoomVisible(zone:string,x:number,z:number,cameraX:number,cameraZ:number):boolean {
  return atResortTV(zone,x,z)&&atResortTV(zone,cameraX,cameraZ);
}

/** Within 20 m of the lounge TV, in front of it: as far back as the sofas. */
export function nearTVRemote(zone:string,x:number,z:number):boolean {
  if(!atResortTV(zone,x,z))return false;
  const screen=RESORT_TV_SCREEN;
  const dx=x-screen.x,dz=z-screen.z;
  return dx*dx+dz*dz<=400 && dx*Math.sin(screen.ry)+dz*Math.cos(screen.ry)>0;
}

const coveringPanels=['showMap','showPhone','showHelp','showCreator','showGameMenu','showResortBar','showTrading','showMarkets','showArena'] as const;
/** A projected browser layer must not cover the game's own foreground panels. */
export function tvMenuObscuresPicture(ui:Partial<Record<typeof coveringPanels[number],boolean>>&{moderation?:unknown}):boolean {
  return coveringPanels.some(key=>ui[key])||ui.moderation!=null;
}
