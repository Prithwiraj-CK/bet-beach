const minutesPerDay = 24 * 60;
const istOffsetMinutes = 330;
const clockFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function indiaHour(now = Date.now()) {
  return ((now / 60_000 + istOffsetMinutes) % minutesPerDay + minutesPerDay) % minutesPerDay / 60;
}

export function indiaClock(now: number) {
  return clockFormatter.format(now);
}
