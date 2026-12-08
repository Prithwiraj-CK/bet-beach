import {Color,MathUtils,Vector3} from 'three';
import {cloudAt,districtHour,rainAt,solarElevation} from './districtWeather';

/** One time-of-day sample shared by the resort sky, water, haze and lamps. */
export const resortDaylight={day:1,dusk:0,night:0,cloud:0,rain:0,zenith:new Color(),horizon:new Color(),sun:new Color(),direction:new Vector3(0,1,0)};

const zenith={day:new Color('#2f78d0'),dusk:new Color('#41579c'),night:new Color('#071027'),rain:new Color('#6f8296')};
const horizon={day:new Color('#b9deee'),dusk:new Color('#ffac6e'),night:new Color('#1d3154'),rain:new Color('#98a8b4')};
const sun={day:new Color('#fff3dc'),dusk:new Color('#ff9a4d'),night:new Color('#9fb6e6')};

/** Same sun path as DistrictLight, so the disc in the sky agrees with the shadows. */
export function sampleResortDaylight(hour=districtHour()){
 const rain=rainAt(hour),cloud=cloudAt(hour),elevation=solarElevation(hour),out=resortDaylight;
 out.cloud=cloud;out.rain=rain;
 out.day=MathUtils.smoothstep(elevation,-.16,.34);
 out.dusk=MathUtils.smoothstep(elevation,-.22,.02)*(1-MathUtils.smoothstep(elevation,.12,.6))*(1-cloud);
 out.night=1-MathUtils.smoothstep(elevation,-.13,.17);
 out.zenith.copy(zenith.night).lerp(zenith.day,out.day).lerp(zenith.dusk,out.dusk*.85).lerp(zenith.rain,cloud*.8).multiplyScalar(1-out.night*cloud*.5);
 out.horizon.copy(horizon.night).lerp(horizon.day,out.day).lerp(horizon.dusk,out.dusk*.9).lerp(horizon.rain,cloud*.8).multiplyScalar(1-out.night*cloud*.5);
 out.sun.copy(sun.night).lerp(sun.dusk,out.day).lerp(sun.day,out.day*(1-out.dusk)).multiplyScalar(1-cloud*.75);
 const azimuth=-.68+(hour-14.3)*.19;
 out.direction.set(Math.sin(azimuth),.12+.67*Math.max(0,elevation),Math.cos(azimuth)).normalize();
 return out;
}
