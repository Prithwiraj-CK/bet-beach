/** Measured longitudinal support of the prepared wooden chaise (local +z is feet).
 * The .012m asset placement and padding clearance are included in the slab centres. */
export const LOUNGER_SUPPORT=[[-1.21,.90],[-.54,.43],[-.12,.33],[.34,.40],[1.20,.12]] as const;
export function loungerSupportHeight(z:number){
 for(let i=1;i<LOUNGER_SUPPORT.length;i++){const[a,y]=LOUNGER_SUPPORT[i-1],[b,v]=LOUNGER_SUPPORT[i];if(z<=b)return y+(v-y)*Math.max(0,Math.min(1,(z-a)/(b-a)))+.09;}
 return LOUNGER_SUPPORT.at(-1)![1]+.09;
}
