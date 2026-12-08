// 'district' means automatic. The value is stored by the server, so it keeps its name.
export const WORLD_TIMES = ['district', 'live', 'morning', 'day', 'sunset', 'night'] as const;
export const WORLD_WEATHER = ['district', 'clear', 'cloudy', 'rain'] as const;
export type WorldConditions = { time: typeof WORLD_TIMES[number]; weather: typeof WORLD_WEATHER[number] };
export type WorldConditionsState = WorldConditions & { revision: number };
export const DEFAULT_WORLD_CONDITIONS: WorldConditionsState = { time: 'district', weather: 'district', revision: 0 };

export function parseWorldConditions(raw: unknown): WorldConditions | null {
  if (!raw || typeof raw !== 'object') return null;
  const { time, weather } = raw as WorldConditions;
  return WORLD_TIMES.includes(time) && WORLD_WEATHER.includes(weather) ? { time, weather } : null;
}
