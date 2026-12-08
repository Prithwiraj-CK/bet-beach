import { useEffect, useState } from 'react';
import { cloudAt, districtHour, rainAt, solarElevation } from '../game/districtWeather';
import { useUI } from '../game/store';

export function DistrictClock() {
  const [now, setNow] = useState(Date.now);
  const settings = useUI((s) => s.worldConditions);
  const clockRuns = settings.time === 'live' || settings.time === 'district';
  useEffect(() => {
    if (!clockRuns) return;
    let timer: number;
    function update() {
      const next = Date.now();
      setNow(next);
      timer = window.setTimeout(update, 60_000 - next % 60_000 + 25);
    }
    update();
    return () => window.clearTimeout(timer);
  }, [clockRuns]);
  const hour = districtHour(now);
  const minutes = Math.floor(hour * 60 + .00001);
  const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  const rain = rainAt(hour) > .05;
  const night = solarElevation(hour) < -.09;
  const cloudy = !rain && cloudAt(hour) > .3;
  const label = rain ? 'Rain' : cloudy ? 'Cloudy' : night ? 'Clear night' : 'Clear';
  return <span className="hud-clock">
    <span role="img" aria-label={label} title={label}>{rain ? '☂' : cloudy ? '☁︎' : night ? '☾' : '☀︎'}</span>
    <time dateTime={time} title={`${time} in-game time, IST`}>{time}</time>
  </span>;
}
