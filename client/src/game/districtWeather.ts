import { MathUtils } from 'three';
import { indiaHour } from './districtClock';
import { useUI } from './store';

const sceneHours = { morning: 8, day: 13.75, sunset: 17.8, night: 22 } as const;

export function districtHour(now?: number) {
  const { worldConditions: { time } } = useUI.getState();
  if (time in sceneHours) return sceneHours[time as keyof typeof sceneHours];
  return indiaHour(now);
}

export function rainAt(hour: number) {
  const { worldConditions: { weather } } = useUI.getState();
  if (weather === 'rain') return 0.86;
  if (weather === 'clear' || weather === 'cloudy') return 0;
  return MathUtils.smoothstep(hour, 16.3, 16.9) * (1 - MathUtils.smoothstep(hour, 18.1, 18.8));
}

export function wetnessAt(hour: number) {
  const { worldConditions: { weather } } = useUI.getState();
  if (weather !== 'district') return rainAt(hour);
  return MathUtils.smoothstep(hour, 16.5, 17.25) * (1 - MathUtils.smoothstep(hour, 18.8, 20.0));
}

/** Overcast amount, 0–1. Rain brings its own cloud. */
export function cloudAt(hour: number) {
  return useUI.getState().worldConditions.weather === 'cloudy' ? .75 : rainAt(hour);
}

export function solarElevation(hour: number) {
  return Math.sin((hour - 6) * Math.PI / 12);
}

export function nightAt(hour: number) {
  return 1 - MathUtils.smoothstep(solarElevation(hour), -0.13, 0.17);
}
