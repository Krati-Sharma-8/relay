import type { Schedule } from '../src/graph';

export function localClock(now: Date, zone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23', weekday: 'short',
  }).formatToParts(now).map(part => [part.type, part.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}`, weekday: ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(parts.weekday) };
}
export function scheduleSlot(schedule: Schedule, now: Date) {
  if (!schedule.active) return;
  const local = localClock(now, schedule.zone);
  if (schedule.days.includes(local.weekday) && schedule.time === local.time) return `${local.day}T${local.time}`;
}
export function nextSchedule(schedule: Schedule, now: Date) {
  if (!schedule.active) return;
  const minute = 60_000;
  const day = 24 * 60 * minute;
  const localNow = localClock(now, schedule.zone);
  const midnight = Date.parse(`${localNow.day}T00:00:00Z`);
  const [hour, minuteOfHour] = schedule.time.split(':').map(Number);
  for (let delta = 0; delta <= 7; delta++) {
    const date = new Date(midnight + delta * day);
    if (!schedule.days.includes(date.getUTCDay())) continue;
    const wallTime = date.getTime() + (hour * 60 + minuteOfHour) * minute;
    const offsets = [-day, 0, day].map(offset => {
      const sample = wallTime + offset;
      const local = localClock(new Date(sample), schedule.zone);
      return Date.parse(`${local.day}T${local.time}:00Z`) - sample;
    });
    const candidates = [...new Set(offsets)].map(offset => wallTime - offset).sort((a, b) => a - b);
    const next = candidates.find(candidate => {
      if (candidate <= now.getTime()) return false;
      const local = localClock(new Date(candidate), schedule.zone);
      return local.day === date.toISOString().slice(0, 10) && local.time === schedule.time;
    });
    if (next !== undefined) return new Date(next).toISOString();
  }
}
export function validSchedule(schedule: Schedule) {
  if (!Array.isArray(schedule.days) || !schedule.days.length || !schedule.days.every(d => Number.isInteger(d) && d >= 0 && d <= 6) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(schedule.time)) return false;
  try {
    localClock(new Date(), schedule.zone);
    return Boolean(schedule.zone);
  } catch {
    return false;
  }
}
export function sheetText(rows: string[][], dateColumn: string, localDay: string) {
  if (rows.length === 0) return '';
  const [header, ...values] = rows;
  const index = dateColumn ? header.indexOf(dateColumn) : -1;
  if (dateColumn && index < 0) throw new Error(`Date column “${dateColumn}” is missing from the sheet.`);
  return values.filter(row => index < 0 || row[index] === localDay).slice(0, 80)
    .map(row => header.map((key, column) => `${key}: ${row[column] ?? ''}`).join(' · ')).join('\n');
}
