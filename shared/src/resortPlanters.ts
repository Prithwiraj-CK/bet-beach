import type {Box} from './world';

/** Raised tropical planting beds. They are solid on client and server alike, and
 * are placed in open ground clear of seats, doors, map pins and staff routes. */
const mirrored=(minX:number,minZ:number,maxX:number,maxZ:number):Box[]=>[
 {minX,minZ,maxX,maxZ},{minX:-maxX,minZ,maxX:-minX,maxZ},
];
export const RESORT_PLANTERS:Box[]=[
 ...mirrored(9,8.6,14,12.4),          // courtyard, framing the medallion
 ...mirrored(12.8,-35,16,-30.4),     // either side of the lagoon bar, behind the cross walk
 ...mirrored(33,10,51,13.4),          // behind the front villas
 ...mirrored(57.4,-56,59,-46),...mirrored(57.4,-38,59,-30),...mirrored(57.4,-18,59,-8),...mirrored(57.4,-1,59,8),
 ...mirrored(24,-64.4,40,-62),        // north terrace
 ...mirrored(11,49.4,20,52.8),        // either side of the arrival gate
];
