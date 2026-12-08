const profiles = {
  low:    { pixelRatio: 0.82, clarityPixelRatio: 1, minimum: 0.67, shadowHz: 0,  avatarDetail: 0,  rainDrops: 40, detail: false, effects: false },
  medium: { pixelRatio: 1.15, minimum: 0.77, shadowHz: 15, avatarDetail: 12, rainDrops: 100, detail: true, effects: false },
  high:   { pixelRatio: 1.50, minimum: 0.85, shadowHz: 24, avatarDetail: 22, rainDrops: 220, detail: true, effects: false },
  ultra:  { pixelRatio: 1.75, minimum: 0.90, shadowHz: 24, avatarDetail: 27, rainDrops: 360, detail: true, effects: true },
} as const;

export type Quality = keyof typeof profiles;
export interface GraphicsProfile {pixelRatio:number;clarityPixelRatio?:number;minimum:number;shadowHz:number;avatarDetail:number;rainDrops:number;detail:boolean;effects:boolean}
/** Old and entry-level graphics chips (and software rendering) cannot hold High: Auto starts them on Low. */
export function isWeakGpu(renderer:string):boolean{
 return /swiftshader|llvmpipe|software rasterizer|basic render|apple a18\b/i.test(renderer)
  // NVIDIA: GeForce 8/9/100/200/300 series, GT 4xx/5xx, GT 610-640, GT 710-740, GT 1010.
  ||/geforce (g ?210|[89]\d{3}\b|(gt|gts)? ?[123]\d{2}\b|gt ?([45]\d{2}|6[1-4]0|7[1-4]0|1010)\b)/i.test(renderer)
  // Intel's older integrated graphics: every "HD Graphics", and UHD 600-630.
  ||/intel.*\b(hd graphics|uhd graphics 6\d{2})\b/i.test(renderer)
  // AMD's older and entry-level parts.
  ||/radeon.*\b(hd [5-8]\d{3}|r[2-5] (graphics|m?\d{3})|vega 3)\b/i.test(renderer);
}
/** Low on a weak chip draws fewer pixels still, and may keep dropping them until frames arrive on time. */
const weakLow={...profiles.low,pixelRatio:.7,clarityPixelRatio:.8,minimum:.5,rainDrops:0};
/** Preserve each chosen preset’s clarity; the frame budget may reduce pixels under load. */
export function profileFor(quality:Quality,resort=false,weak=false):GraphicsProfile{
 if(weak&&quality==='low')return weakLow;
 if(resort&&quality!=='low'){
  // Resort shadow budgets remain separate from display clarity.
  const island=resortLimits[quality];
  return {...profiles[quality],pixelRatio:island.pixelRatio,clarityPixelRatio:island.pixelRatio,shadowHz:island.shadowHz,minimum:island.minimum};
 }
 return profiles[quality];
}
// Real-time shadows were High's largest single cost; the baked ground shading covers it.
const resortLimits={medium:{pixelRatio:1,minimum:.77,shadowHz:0},high:{pixelRatio:1.5,minimum:1,shadowHz:0},ultra:{pixelRatio:1.75,minimum:1.25,shadowHz:24}} as const;
