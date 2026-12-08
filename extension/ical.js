// SPDX-License-Identifier: GPL-3.0-or-later
// Minimal iCalendar (RFC 5545) reader: events, all-day events, recurrences,
// exceptions and moved instances. Plain JavaScript, no GNOME Shell imports.

function parseIcsDate(val, params) {
    const allDay = params.includes('VALUE=DATE') || /^\d{8}$/.test(val);
    const y = +val.slice(0, 4), mo = +val.slice(4, 6) - 1, d = +val.slice(6, 8);
    if (allDay)
        return {date: new Date(y, mo, d), allDay: true};
    const h = +val.slice(9, 11), mi = +val.slice(11, 13), s = +val.slice(13, 15) || 0;
    if (val.endsWith('Z'))
        return {date: new Date(Date.UTC(y, mo, d, h, mi, s)), allDay: false};
    // TZID: treated as local time
    return {date: new Date(y, mo, d, h, mi, s), allDay: false};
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
            ev = {};
        } else if (line === 'END:VEVENT') {
            if (ev?.start && !ev.cancelled)
                events.push(ev);
            ev = null;
        } else if (ev) {
            const i = line.indexOf(':');
            if (i < 0)
                continue;
            const [name, ...params] = line.slice(0, i).split(';');
            const val = line.slice(i + 1);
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
                (ev.exdates ??= []).push(...val.split(',').map(v => parseIcsDate(v, params).date.getTime()));
        }
    }
    return events;
}

export function occurrences(ev, from, to) {
    const out = [];
    const s = ev.start.date;
    const dur = Math.max(ev.end ? ev.end.date - s : 0, 1);
    const keep = d => d.getTime() + dur > from && !ev.exdates?.includes(d.getTime());
    if (!ev.rrule) {
        if (s < to && keep(s))
            out.push(s);
        return out;
    }
    const r = ev.rrule;
    const iv = +(r.INTERVAL || 1);
    const until = r.UNTIL ? parseIcsDate(r.UNTIL, []).date : null;
    const count = r.COUNT ? +r.COUNT : Infinity;
    let n = 0;
    const push = d => {
        if ((until && d > until) || n++ >= count || d >= to)
            return false;
        if (keep(d))
            out.push(new Date(d));
        return true;
    };
    const WD = {SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6};
    if (r.FREQ === 'WEEKLY' && r.BYDAY) {
        const days = r.BYDAY.split(',').map(x => WD[x.slice(-2)]).sort((a, b) => a - b);
        const week = new Date(s);
        week.setDate(s.getDate() - s.getDay());
        for (let w = 0; w < 3000; w++) {
            for (const wd of days) {
                const d = new Date(week);
                d.setDate(week.getDate() + wd);
                if (d >= s && !push(d))
                    return out;
            }
            week.setDate(week.getDate() + 7 * iv);
        }
        return out;
    }
    const d = new Date(s);
    for (let i = 0; i < 6000; i++) {
        if (!push(d))
            return out;
        if (r.FREQ === 'DAILY')
            d.setDate(d.getDate() + iv);
        else if (r.FREQ === 'WEEKLY')
            d.setDate(d.getDate() + 7 * iv);
        else if (r.FREQ === 'MONTHLY')
            d.setMonth(d.getMonth() + iv);
        else if (r.FREQ === 'YEARLY')
            d.setFullYear(d.getFullYear() + iv);
        else
            return out;
    }
    return out;
}
