// SPDX-License-Identifier: GPL-3.0-or-later
// Minimal iCalendar (RFC 5545) reader: events, all-day events, recurrences,
// exceptions and moved instances, with time zones. No GNOME Shell imports.

import GLib from 'gi://GLib';

// "Wall" times (the clock time written in the calendar) are kept as numbers
// built with Date.UTC(), so date arithmetic never trips over daylight saving.
// They are turned into real instants with the event's zone only at the end.

const WEEKDAYS = {SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6};
const DAY = 86400000;

const tzCache = new Map();

function timeZone(id) {
    if (!tzCache.has(id)) {
        let tz = null;
        try {
            tz = GLib.TimeZone.new_identifier(id); // null if unknown
        } catch {}
        tzCache.set(id, tz);
    }
    return tzCache.get(id);
}

// zone: 'utc', 'local' (floating / all-day) or a GLib.TimeZone
function toReal(wall, zone) {
    if (zone === 'utc')
        return new Date(wall);
    const w = new Date(wall);
    if (zone === 'local') {
        return new Date(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate(),
            w.getUTCHours(), w.getUTCMinutes(), w.getUTCSeconds());
    }
    const dt = GLib.DateTime.new(zone, w.getUTCFullYear(), w.getUTCMonth() + 1, w.getUTCDate(),
        w.getUTCHours(), w.getUTCMinutes(), w.getUTCSeconds());
    return dt ? new Date(dt.to_unix() * 1000) : toReal(wall, 'local');
}

function paramValue(params, name) {
    const p = params.find(x => x.toUpperCase().startsWith(`${name}=`));
    return p ? p.slice(name.length + 1).replace(/^"|"$/g, '') : null;
}

// Parses DATE / DATE-TIME values. `fallbackZone` is used for floating values
// that belong to a zoned event (e.g. UNTIL without "Z").
function parseIcsDate(val, params, fallbackZone = 'local') {
    const y = +val.slice(0, 4), mo = +val.slice(4, 6) - 1, d = +val.slice(6, 8);
    const allDay = params.includes('VALUE=DATE') || /^\d{8}$/.test(val);
    if (allDay) {
        const wall = Date.UTC(y, mo, d);
        return {date: toReal(wall, 'local'), wall, zone: 'local', allDay: true};
    }
    const h = +val.slice(9, 11), mi = +val.slice(11, 13), s = +val.slice(13, 15) || 0;
    const wall = Date.UTC(y, mo, d, h, mi, s);
    let zone = fallbackZone;
    if (val.endsWith('Z'))
        zone = 'utc';
    else if (paramValue(params, 'TZID'))
        zone = timeZone(paramValue(params, 'TZID')) ?? 'local';
    return {date: toReal(wall, zone), wall, zone, allDay: false};
}

export function unescapeIcs(v) {
    return v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1');
}

export function parseIcs(text) {
    const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
    const events = [];
    let ev = null;
    for (const line of lines) {
        if (line === 'BEGIN:VEVENT') {
            ev = {exdateRaw: []};
        } else if (line === 'END:VEVENT') {
            if (ev?.start && !ev.cancelled) {
                // values that depend on the event's zone are resolved at the end
                ev.exdates = ev.exdateRaw.map(([v, p]) => parseIcsDate(v, p, ev.start.zone).date.getTime());
                delete ev.exdateRaw;
                events.push(ev);
            }
            ev = null;
        } else if (ev) {
            const i = line.indexOf(':');
            if (i < 0)
                continue;
            const [name, ...params] = line.slice(0, i).split(';');
            const val = line.slice(i + 1).trim();
            if (name === 'DTSTART')
                ev.start = parseIcsDate(val, params);
            else if (name === 'DTEND')
                ev.end = parseIcsDate(val, params);
            else if (name === 'SUMMARY')
                ev.title = unescapeIcs(val);
            else if (name === 'UID')
                ev.uid = val;
            else if (name === 'RECURRENCE-ID')
                ev.recurrenceId = parseIcsDate(val, params).date;
            else if (name === 'RRULE')
                ev.rrule = Object.fromEntries(val.split(';').map(p => p.split('=')));
            else if (name === 'STATUS' && val === 'CANCELLED')
                ev.cancelled = true;
            else if (name === 'EXDATE')
                ev.exdateRaw.push(...val.split(',').map(v => [v, params]));
        }
    }
    return events;
}

// ---------------------------------------------------------------- recurrence helpers

function daysInMonth(y, m) {
    return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
}

function wallOf(y, m, d, timeOfDay) {
    return Date.UTC(y, m, d) + timeOfDay;
}

// "2TU" → {n: 2, wd: 2}; "-1FR" → {n: -1, wd: 5}; "MO" → {n: 0, wd: 1}
function parseByDay(list) {
    return list.split(',').map(x => {
        const m = /^([+-]?\d+)?([A-Z]{2})$/.exec(x.trim());
        return m ? {n: m[1] ? +m[1] : 0, wd: WEEKDAYS[m[2]]} : null;
    }).filter(x => x && x.wd !== undefined);
}

// days (1..31) of month y/m matching BYDAY entries
function byDayInMonth(y, m, rules) {
    const len = daysInMonth(y, m);
    const firstWd = new Date(Date.UTC(y, m, 1)).getUTCDay();
    const days = new Set();
    for (const {n, wd} of rules) {
        const all = [];
        for (let d = 1 + ((wd - firstWd + 7) % 7); d <= len; d += 7)
            all.push(d);
        if (n === 0)
            all.forEach(d => days.add(d));
        else if (n > 0 && all[n - 1])
            days.add(all[n - 1]);
        else if (n < 0 && all[all.length + n])
            days.add(all[all.length + n]);
    }
    return [...days];
}

// days (1..31) of month y/m for BYMONTHDAY (negative counts from the end)
function byMonthDay(y, m, list) {
    const len = daysInMonth(y, m);
    return list.split(',').map(Number).map(v => v < 0 ? len + 1 + v : v)
        .filter(d => d >= 1 && d <= len);
}

function applySetPos(sorted, setpos) {
    if (!setpos)
        return sorted;
    const out = setpos.split(',').map(Number)
        .map(p => p > 0 ? sorted[p - 1] : sorted[sorted.length + p])
        .filter(x => x !== undefined);
    return [...new Set(out)].sort((a, b) => a - b);
}

// Yields candidate wall times, period by period, in chronological order
function* candidates(r, start) {
    const s = new Date(start);
    const tod = start - Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate());
    const iv = Math.max(1, +(r.INTERVAL || 1));
    const byDay = r.BYDAY ? parseByDay(r.BYDAY) : null;
    const byMonth = r.BYMONTH ? r.BYMONTH.split(',').map(x => +x - 1).sort((a, b) => a - b) : null;

    if (r.FREQ === 'DAILY') {
        for (let w = start; ; w += iv * DAY)
            yield [w];
    } else if (r.FREQ === 'WEEKLY') {
        const wkst = WEEKDAYS[r.WKST] ?? 1;
        const offset = (s.getUTCDay() - wkst + 7) % 7;
        const days = byDay ? byDay.map(b => (b.wd - wkst + 7) % 7).sort((a, b) => a - b) : [offset];
        for (let week = start - offset * DAY; ; week += 7 * iv * DAY)
            yield applySetPos(days.map(d => week + d * DAY), r.BYSETPOS);
    } else if (r.FREQ === 'MONTHLY') {
        for (let k = 0; ; k += iv) {
            const y = s.getUTCFullYear() + Math.floor((s.getUTCMonth() + k) / 12);
            const m = (s.getUTCMonth() + k) % 12;
            if (byMonth && !byMonth.includes(m)) {
                yield [];
                continue;
            }
            let days;
            if (byDay)
                days = byDayInMonth(y, m, byDay);
            else if (r.BYMONTHDAY)
                days = byMonthDay(y, m, r.BYMONTHDAY);
            else
                days = s.getUTCDate() <= daysInMonth(y, m) ? [s.getUTCDate()] : []; // the 31st skips short months
            if (r.BYDAY && r.BYMONTHDAY) {
                const md = byMonthDay(y, m, r.BYMONTHDAY);
                days = days.filter(d => md.includes(d));
            }
            yield applySetPos(days.sort((a, b) => a - b).map(d => wallOf(y, m, d, tod)), r.BYSETPOS);
        }
    } else if (r.FREQ === 'YEARLY') {
        const months = byMonth ?? [s.getUTCMonth()];
        for (let y = s.getUTCFullYear(); ; y += iv) {
            const out = [];
            for (const m of months) {
                let days;
                if (byDay)
                    days = byDayInMonth(y, m, byDay);
                else if (r.BYMONTHDAY)
                    days = byMonthDay(y, m, r.BYMONTHDAY);
                else
                    days = s.getUTCDate() <= daysInMonth(y, m) ? [s.getUTCDate()] : []; // Feb 29 only in leap years
                out.push(...days.map(d => wallOf(y, m, d, tod)));
            }
            yield applySetPos(out.sort((a, b) => a - b), r.BYSETPOS);
        }
    }
}

// Real start times (Date) of the event's instances that overlap [from, to)
export function occurrences(ev, from, to) {
    const out = [];
    const s = ev.start;
    const dur = Math.max(ev.end ? ev.end.date - s.date : 0, 1);
    const keep = d => d.getTime() + dur > from && !ev.exdates?.includes(d.getTime());
    if (!ev.rrule) {
        if (s.date < to && keep(s.date))
            out.push(s.date);
        return out;
    }
    const r = ev.rrule;
    if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(r.FREQ)) {
        if (s.date < to && keep(s.date))
            out.push(s.date);
        return out;
    }
    const until = r.UNTIL ? parseIcsDate(r.UNTIL, [], s.zone).date : null;
    const count = r.COUNT ? +r.COUNT : Infinity;
    let n = 0;
    let periods = 0;
    for (const period of candidates(r, s.wall)) {
        if (++periods > 20000)
            break;
        for (const wall of period) {
            if (wall < s.wall)
                continue;
            const real = toReal(wall, s.zone);
            if ((until && real > until) || n >= count || real >= to)
                return out;
            n++;
            if (keep(real))
                out.push(real);
        }
        // an empty first period must not stop the search; a far future one does
        if (!period.length && toReal(s.wall, s.zone) >= to)
            return out;
    }
    return out;
}
