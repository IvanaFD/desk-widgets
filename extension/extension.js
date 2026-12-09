// Desk Widgets — desktop widgets for GNOME Shell: analog clock, week calendar
// (iCal / Google Calendar), Spotify, photo album and a to-do list.
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Settings live in GSettings (see prefs.js). Calendars and to-dos are stored in
// ~/.config/desk-widgets/ (calendars.json is 0600), never inside the extension.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import GdkPixbuf from 'gi://GdkPixbuf';
import Soup from 'gi://Soup?version=3.0';
import cairo from 'cairo';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {THEMES, SYSTEM_ACCENTS, mix, hexToRgb} from './themes.js';
import {parseIcs, occurrences, unescapeIcs} from './ical.js';

const GAP = 14;
let TILE = 220;
let WIDE = TILE * 2 + GAP;
let K = TILE / 170; // scale factor relative to the original design

function setTileSize(size) {
    TILE = Math.max(140, Math.min(400, Math.round(+size || 220)));
    WIDE = TILE * 2 + GAP;
    K = TILE / 170;
}

const IMG_EXT = /\.(jpe?g|png|webp|gif|bmp|tiff?)$/i;

const decoder = new TextDecoder();

const NAME = 'desk-widgets';
const LOG = '[desk-widgets]';

// Accent colour of the active theme (used by the clock drawing)
let ACCENT = '#c8246b';

// 24h/12h, following the GNOME clock setting
let CLOCK_12H = false;

function configDir() {
    return GLib.build_filenamev([GLib.get_user_config_dir(), NAME]);
}

function cacheDir() {
    const d = GLib.build_filenamev([GLib.get_user_cache_dir(), NAME]);
    GLib.mkdir_with_parents(d, 0o755);
    return d;
}

// Calendars (with their private iCal addresses) are kept in a 0600 JSON file
function loadConfig() {
    const path = GLib.build_filenamev([configDir(), 'calendars.json']);
    try {
        const [, bytes] = GLib.file_get_contents(path);
        const cfg = JSON.parse(decoder.decode(bytes));
        return {calendars: Array.isArray(cfg.calendars) ? cfg.calendars : []};
    } catch (e) {
        if (GLib.file_test(path, GLib.FileTest.EXISTS))
            console.warn(`${LOG} invalid calendars.json: ${e.message}`);
        return {calendars: []};
    }
}

function fileUri(path) {
    return Gio.File.new_for_path(path).get_uri();
}

function bgStyle(path) {
    return `background-image: url("${fileUri(path)}");`;
}

// Scrollbar that stays hidden until the pointer hovers or the user scrolls
function autoHideScrollbar(scroll) {
    // in GNOME 51 the bar is an St.ScrollBar child of the ScrollView
    const bar = scroll.get_children().find(c => c instanceof St.ScrollBar && c.adjustment === scroll.vadjustment);
    if (!bar)
        return;
    bar.opacity = 0;
    scroll.track_hover = true;
    let hideId = 0;
    const show = visible => {
        bar.remove_transition('opacity');
        bar.ease({opacity: visible ? 255 : 0, duration: visible ? 150 : 400, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    };
    scroll.connect('notify::hover', () => show(scroll.hover));
    scroll.connect('scroll-event', () => {
        show(true);
        if (hideId)
            GLib.source_remove(hideId);
        hideId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1200, () => {
            hideId = 0;
            if (!scroll.hover)
                show(false);
            return GLib.SOURCE_REMOVE;
        });
        return Clutter.EVENT_PROPAGATE;
    });
    scroll.connect('destroy', () => {
        if (hideId)
            GLib.source_remove(hideId);
        hideId = 0;
    });
}

function ellipsize(label) {
    label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    label.clutter_text.line_wrap = false;
    return label;
}

// ---------------------------------------------------------------- Clock

class ClockWidget {
    constructor() {
        this.actor = new St.Bin({style_class: 'wr-tile wr-clock', width: TILE, height: TILE});
        this._area = new St.DrawingArea({width: TILE, height: TILE});
        this._area.connect('repaint', a => this._draw(a));
        this.actor.set_child(this._area);
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            this._area.queue_repaint();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _draw(area) {
        const cr = area.get_context();
        const [w, h] = area.get_surface_size();
        const cx = w / 2, cy = h / 2;
        const r = Math.min(w, h) / 2 - 13 * K;
        const now = GLib.DateTime.new_now_local();
        const sec = now.get_second();
        const min = now.get_minute() + sec / 60;
        const hour = (now.get_hour() % 12) + min / 60;

        // dial
        cr.arc(cx, cy, r, 0, 2 * Math.PI);
        cr.setSourceRGBA(1, 1, 1, 0.06);
        cr.fill();

        // minute ticks
        for (let i = 0; i < 60; i++) {
            if (i % 5 === 0)
                continue;
            const a = i * Math.PI / 30;
            cr.setSourceRGBA(1, 1, 1, 0.22);
            cr.setLineWidth(1);
            cr.moveTo(cx + Math.sin(a) * (r - 4 * K), cy - Math.cos(a) * (r - 4 * K));
            cr.lineTo(cx + Math.sin(a) * (r - 8 * K), cy - Math.cos(a) * (r - 8 * K));
            cr.stroke();
        }

        // numbers
        cr.selectFontFace('Adwaita Sans', cairo.FontSlant.NORMAL, cairo.FontWeight.BOLD);
        cr.setFontSize(13 * K);
        for (let n = 1; n <= 12; n++) {
            const a = n * Math.PI / 6;
            const t = String(n);
            const ext = cr.textExtents(t);
            const tx = cx + Math.sin(a) * (r - 17 * K) - (ext.width / 2 + ext.xBearing);
            const ty = cy - Math.cos(a) * (r - 17 * K) - (ext.height / 2 + ext.yBearing);
            cr.setSourceRGBA(1, 1, 1, n % 3 === 0 ? 0.95 : 0.7);
            cr.moveTo(tx, ty);
            cr.showText(t);
        }

        const hand = (angle, len, width, rgba, tail = 0) => {
            cr.setLineCap(cairo.LineCap.ROUND);
            cr.setLineWidth(width);
            cr.setSourceRGBA(...rgba);
            cr.moveTo(cx - Math.sin(angle) * tail, cy + Math.cos(angle) * tail);
            cr.lineTo(cx + Math.sin(angle) * len, cy - Math.cos(angle) * len);
            cr.stroke();
        };
        hand(hour * Math.PI / 6, r * 0.5, 5 * K, [1, 1, 1, 1]);
        hand(min * Math.PI / 30, r * 0.74, 3.5 * K, [1, 1, 1, 1]);
        const [ar, ag, ab] = hexToRgb(ACCENT).map(v => v / 255);
        hand(sec * Math.PI / 30, r * 0.84, 1.6 * K, [ar, ag, ab, 1], 14 * K);

        cr.arc(cx, cy, 4.5 * K, 0, 2 * Math.PI);
        cr.setSourceRGBA(1, 1, 1, 1);
        cr.fill();
        cr.arc(cx, cy, 2.2 * K, 0, 2 * Math.PI);
        cr.setSourceRGBA(ar, ag, ab, 1);
        cr.fill();

        cr.$dispose();
    }

    destroy() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
        this.actor.destroy();
    }
}

// ---------------------------------------------------------------- Digital clock

class DigitalClockWidget {
    constructor() {
        this.actor = new St.BoxLayout({
            style_class: 'wr-tile wr-dclock',
            orientation: Clutter.Orientation.VERTICAL,
            width: TILE,
            height: TILE,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const center = {x_align: Clutter.ActorAlign.CENTER};
        this._day = new St.Label({style_class: 'wr-dclock-day', ...center,
            style: `font-size: ${Math.round(12 * K)}px;`});
        const row = new St.BoxLayout({style_class: 'wr-dclock-row', ...center});
        this._time = new St.Label({style_class: 'wr-dclock-time',
            style: `font-size: ${Math.round(46 * K)}px;`});
        this._ampm = new St.Label({style_class: 'wr-dclock-ampm', y_align: Clutter.ActorAlign.END,
            style: `font-size: ${Math.round(13 * K)}px; padding-bottom: ${Math.round(9 * K)}px;`});
        row.add_child(this._time);
        row.add_child(this._ampm);
        this._date = new St.Label({style_class: 'wr-dclock-date', ...center,
            style: `font-size: ${Math.round(13 * K)}px;`});
        for (const l of [this._day, this._date])
            l.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        this.actor.add_child(new St.Widget({y_expand: true}));
        this.actor.add_child(this._day);
        this.actor.add_child(row);
        this.actor.add_child(this._date);
        this.actor.add_child(new St.Widget({y_expand: true}));

        this._update();
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            this._update();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _update() {
        const now = GLib.DateTime.new_now_local();
        const time = now.format(CLOCK_12H ? '%-I:%M' : '%H:%M');
        if (time === this._last)
            return;
        this._last = time;
        this._time.text = time;
        this._ampm.text = CLOCK_12H ? (now.format('%p') ?? '') : '';
        this._ampm.visible = CLOCK_12H;
        this._day.text = (now.format('%A') ?? '').toUpperCase();
        // TRANSLATORS: date under the digital clock, in GLib strftime format
        // (%B month name, %-d day number). E.g. Spanish: "%-d de %B".
        const date = now.format(_('%B %-d')) ?? '';
        this._date.text = date.charAt(0).toUpperCase() + date.slice(1);
    }

    destroy() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
        this.actor.destroy();
    }
}

// ---------------------------------------------------------------- Calendar (Google Calendar-like week view)

// marks a string for translation; it is translated later, when shown
const N_ = x => x;

// Event colours: a warm, earthy palette plus Google Calendar classics
const PALETTE = [
    [N_('Dust grey'), '#d1d1d0'], [N_('Rosy grey'), '#b8aaa8'], [N_('Taupe'), '#9c7b79'], [N_('Dark taupe'), '#7c5c5a'],
    [N_('Light olive'), '#8b8f4c'], [N_('Olive'), '#545818'], [N_('Wine'), '#8e2f4a'], [N_('Burgundy'), '#600924'],
    [N_('Tomato'), '#d50000'], [N_('Tangerine'), '#f4511e'], [N_('Banana'), '#f6bf26'], [N_('Basil'), '#0b8043'],
    [N_('Peacock'), '#039be5'], [N_('Blueberry'), '#3f51b5'], [N_('Grape'), '#8e24aa'], [N_('Flamingo'), '#e67c73'],
];
// order in which new calendars get a colour (varied)
const NEW_ORDER = [6, 12, 11, 9, 14, 2, 5, 13, 0, 15, 8, 10, 4, 1, 7, 3];
const HORA_PX = 40;
const GUTTER = 34;
const DAY_MS = 86400000;

function saveConfig(cfg) {
    const dir = configDir();
    GLib.mkdir_with_parents(dir, 0o755);
    const path = GLib.build_filenamev([dir, 'calendars.json']);
    // make it private before writing the (secret) addresses
    if (!GLib.file_test(path, GLib.FileTest.EXISTS))
        GLib.file_set_contents(path, '');
    try {
        Gio.File.new_for_path(path).set_attribute_uint32('unix::mode', 0o600, Gio.FileQueryInfoFlags.NONE, null);
    } catch {}
    GLib.file_set_contents(path, `${JSON.stringify({calendars: cfg.calendars}, null, 2)}\n`);
}

function textOn(hex) {
    const n = parseInt(hex.slice(1), 16);
    const lum = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
    return lum > 170 ? '#202124' : '#ffffff';
}

function hhmm(d) {
    const m = String(d.getMinutes()).padStart(2, '0');
    if (!CLOCK_12H)
        return `${d.getHours()}:${m}`;
    return `${d.getHours() % 12 || 12}:${m}${d.getHours() < 12 ? 'a' : 'p'}`;
}

function hourLabel(h) {
    if (!CLOCK_12H)
        return `${h}:00`;
    return `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
}

// Localised month/day names via GLib (follows the system language)
function gdt(d) {
    return GLib.DateTime.new_local(d.getFullYear(), d.getMonth() + 1, d.getDate(), 12, 0, 0);
}

function monthName(d, abbr = false) {
    const t = gdt(d).format(abbr ? '%b' : '%OB') ?? '';
    return t.charAt(0).toUpperCase() + t.slice(1).replace(/\.$/, '');
}

function weekdayShort(d) {
    return (gdt(d).format('%a') ?? '').replace(/\.$/, '').toUpperCase();
}

function capitalize(t) {
    return t.charAt(0).toUpperCase() + t.slice(1);
}

function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function sameMonth(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
}

// "December 2026" or "Nov – Dec 2026"; short: "Dec" or "Nov – Dec"
function rangeTitle(first, last, short = false) {
    const year = short ? '' : ` ${last.getFullYear()}`;
    return first.getMonth() === last.getMonth() && first.getFullYear() === last.getFullYear()
        ? `${monthName(first, short)}${year}`
        : `${monthName(first, true)} – ${monthName(last, true)}${year}`;
}

const VIEWS = ['day', 'week', 'month', 'agenda'];
const VIEW_NAMES = {day: N_('Day'), week: N_('Week'), month: N_('Month'), agenda: N_('Agenda')};
const AGENDA_DAYS = 14;

class CalendarWidget {
    constructor(cfg, session, width, height, view, onViewChanged) {
        this._cfg = cfg;
        this._session = session;
        this._width = width;
        this._height = height;
        this._data = new Map();
        this._view = VIEWS.includes(view) ? view : 'week';
        this._onViewChanged = onViewChanged;
        this._anchor = null; // day being looked at; null means today
        this._settingsOpen = false;
        this._paletteFor = -1;
        this._confirmRemove = -1;
        this._grab = null;
        this._lastKey = '';

        const inner = width - 2 * 12;
        this._inner = inner;
        this._bodyH = height - 2 * 12 - 30 - 6; // minus padding, header and spacing
        this._narrow = inner < 380; // small widgets: shorter, smaller titles

        this.actor = new St.BoxLayout({
            style_class: 'wr-tile wr-wk',
            orientation: Clutter.Orientation.VERTICAL,
            width,
            height,
            reactive: true,
        });

        // header
        const header = new St.BoxLayout({style_class: 'wr-wk-header'});
        this._title = ellipsize(new St.Label({style_class: 'wr-wk-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        if (this._narrow)
            this._title.style = 'font-size: 13px;';
        this._status = new St.Label({style_class: 'wr-wk-status', y_align: Clutter.ActorAlign.CENTER});
        const btn = (icon, cb) => {
            const b = new St.Button({style_class: 'wr-wk-btn', can_focus: false,
                child: new St.Icon({icon_name: icon, icon_size: 14}), y_align: Clutter.ActorAlign.CENTER});
            b.connect('clicked', cb);
            return b;
        };
        // switches Day → Week → Month → Agenda
        this._viewBtn = new St.Button({style_class: 'wr-wk-today wr-wk-view', can_focus: false, y_align: Clutter.ActorAlign.CENTER});
        this._viewBtn.connect('clicked', () => {
            this._setView(VIEWS[(VIEWS.indexOf(this._view) + 1) % VIEWS.length]);
            this._onViewChanged?.(this._view);
        });
        const today = new St.Button({style_class: 'wr-wk-today', label: _('Today'), can_focus: false, y_align: Clutter.ActorAlign.CENTER});
        today.connect('clicked', () => {
            this._userScrollAt = 0;
            this._go(null);
            this._follow();
        });
        if (this._narrow) {
            for (const b of [this._viewBtn, today])
                b.style = 'padding: 3px 7px; font-size: 10px;';
        }
        header.add_child(this._title);
        header.add_child(this._status);
        header.add_child(this._viewBtn);
        header.add_child(today);
        header.add_child(btn('go-previous-symbolic', () => this._step(-1)));
        header.add_child(btn('go-next-symbolic', () => this._step(1)));
        header.add_child(btn('view-refresh-symbolic', () => this._fetchAll()));
        this._gear = btn('emblem-system-symbolic', () => this._toggleSettings());
        header.add_child(this._gear);
        this.actor.add_child(header);

        // day / week view (hour grid)
        this._weekView = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true, y_expand: true});
        this._daysHeader = new St.Widget({height: 46, width: inner});
        this._allDay = new St.Widget({width: inner});
        this._viewport = new St.Viewport({layout_manager: new Clutter.FixedLayout(), width: inner});
        this._scroll = new St.ScrollView({
            style_class: 'wr-wk-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            x_expand: true,
            y_expand: true,
        });
        this._scroll.set_child(this._viewport);
        autoHideScrollbar(this._scroll);
        this._userScrollAt = 0;
        this._scroll.connect('scroll-event', () => {
            this._userScrollAt = Date.now();
            return Clutter.EVENT_PROPAGATE;
        });
        this._scroll.vadjustment.connect('notify::value', () => {
            if (!this._programmatic && this._scroll.get_vscroll_bar?.()?.hover)
                this._userScrollAt = Date.now();
        });
        this._weekView.add_child(this._daysHeader);
        this._weekView.add_child(this._allDay);
        this._weekView.add_child(this._scroll);
        this.actor.add_child(this._weekView);

        // month view
        this._monthView = new St.Widget({width: inner, height: this._bodyH, visible: false});
        this.actor.add_child(this._monthView);

        // agenda view (list of upcoming events)
        this._agendaList = new St.BoxLayout({style_class: 'wr-ag', orientation: Clutter.Orientation.VERTICAL, width: inner - 6});
        this._agendaScroll = new St.ScrollView({
            style_class: 'wr-wk-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            x_expand: true,
            y_expand: true,
            visible: false,
        });
        this._agendaScroll.set_child(this._agendaList);
        autoHideScrollbar(this._agendaScroll);
        this.actor.add_child(this._agendaScroll);

        // settings view (calendars and colours)
        this._settingsW = inner - 6;
        this._settingsList = new St.BoxLayout({style_class: 'wr-wk-settings', orientation: Clutter.Orientation.VERTICAL,
            width: this._settingsW});
        this._settingsScroll = new St.ScrollView({
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            x_expand: true,
            y_expand: true,
            visible: false,
        });
        this._settingsScroll.set_child(this._settingsList);
        autoHideScrollbar(this._settingsScroll);
        this.actor.add_child(this._settingsScroll);

        this._entry = new St.Entry({
            style_class: 'wr-todo-entry wr-wk-entry',
            hint_text: _('Paste the iCal (.ics) address…'),
            can_focus: true,
            x_expand: true,
            width: inner - 6 - 16,
        });
        this._entry.clutter_text.max_length = 600;
        this._entry.set_primary_icon(new St.Icon({icon_name: 'list-add-symbolic', icon_size: 16, style_class: 'wr-todo-add'}));
        this._entry.connect('primary-icon-clicked', () => {
            if (this._entry.text.trim())
                this._addCalendar();
            else
                global.stage.set_key_focus(this._entry.clutter_text);
        });
        this._entry.clutter_text.connect('activate', () => this._addCalendar());
        this._entry.clutter_text.connect('key-focus-in', () => {
            if (!this._grab) {
                GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                    if (this.actor)
                        this._startEditing();
                    return GLib.SOURCE_REMOVE;
                });
            }
        });

        this._showView();
        this._render();
        this._fetchAll();
        this._tick = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => {
            if (!this._settingsOpen) {
                this._render();
                this._follow();
            }
            return GLib.SOURCE_CONTINUE;
        });
        this._refresh = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 5 * 60, () => {
            this._fetchAll();
            return GLib.SOURCE_CONTINUE;
        });
    }

    // ---------- data

    _fetchAll() {
        for (const cal of this._cfg.calendars)
            this._fetch(cal);
        if (!this._cfg.calendars.length)
            this._render();
    }

    _fetch(cal) {
        const url = cal.url.trim().replace(/^webcal:/, 'https:');
        let msg = null;
        try {
            msg = Soup.Message.new('GET', url);
        } catch {}
        if (!msg) {
            this._data.set(cal.url, {...this._data.get(cal.url), error: _('Invalid address')});
            this._render();
            return;
        }
        this._session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null, (s, res) => {
            const prev = this._data.get(cal.url) ?? {};
            try {
                const bytes = s.send_and_read_finish(res);
                if (msg.get_status() !== 200)
                    throw new Error(msg.get_status() === 404 ? _('Not found (is it the public address?)') : _('HTTP error %d').format(msg.get_status()));
                const text = decoder.decode(bytes.get_data());
                if (!text.includes('BEGIN:VCALENDAR'))
                    throw new Error(_('Not an iCal calendar'));
                const name = unescapeIcs((/^X-WR-CALNAME:(.*)$/m.exec(text)?.[1] ?? '').trim());
                this._data.set(cal.url, {events: parseIcs(text), name, error: null});
                if (name && cal.name !== name && this._cfg.calendars.includes(cal)) {
                    cal.name = name;
                    saveConfig(this._cfg);
                }
            } catch (e) {
                console.warn(`${LOG} calendar: ${e.message}`);
                this._data.set(cal.url, {...prev, error: e.message});
            }
            if (this.actor)
                this._render();
        });
    }

    _collect(from, to) {
        const out = [];
        for (const cal of this._cfg.calendars) {
            const d = this._data.get(cal.url);
            if (!d?.events)
                continue;
            // moved/edited instances of recurring events (RECURRENCE-ID)
            const overridden = new Set(d.events.filter(e => e.recurrenceId && e.uid)
                .map(e => `${e.uid}|${e.recurrenceId.getTime()}`));
            const seen = new Set();
            for (const ev of d.events) {
                const allDay = ev.start.allDay;
                const dur = Math.max(ev.end ? ev.end.date - ev.start.date : 0, allDay ? DAY_MS : 15 * 60000);
                for (const s of occurrences(ev, from.getTime(), to)) {
                    if (ev.rrule && ev.uid && overridden.has(`${ev.uid}|${s.getTime()}`))
                        continue;
                    const key = `${ev.uid ?? ev.title}|${s.getTime()}`;
                    if (seen.has(key))
                        continue;
                    seen.add(key);
                    out.push({title: ev.title || _('(no title)'), start: s, end: new Date(s.getTime() + dur), allDay, color: cal.color});
                }
            }
        }
        return out.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
    }

    // ---------- navigation

    // the day being looked at (midnight)
    _day() {
        const a = this._anchor ?? new Date();
        return new Date(a.getFullYear(), a.getMonth(), a.getDate());
    }

    _go(day) {
        // back on today: follow the current date again as days go by
        this._anchor = day && sameDay(day, new Date()) ? null : day;
        if (this._settingsOpen)
            this._toggleSettings(false);
        else
            this._render();
    }

    _step(dir) {
        const d = this._day();
        if (this._view === 'month')
            d.setMonth(d.getMonth() + dir, 1);
        else
            d.setDate(d.getDate() + dir * {day: 1, week: 7, agenda: AGENDA_DAYS}[this._view]);
        if (this._view === 'month' && sameMonth(d, new Date()))
            this._go(null);
        else
            this._go(d);
    }

    _setView(view) {
        if (!VIEWS.includes(view) || view === this._view)
            return;
        this._view = view;
        this._lastKey = '';
        if (this._settingsOpen)
            this._toggleSettings(false);
        else {
            this._showView();
            this._render();
        }
    }

    // called when the setting changes (e.g. from the preferences window)
    setView(view) {
        this._setView(view);
    }

    _showView() {
        const open = this._settingsOpen;
        const grid = this._view === 'day' || this._view === 'week';
        this._weekView.visible = !open && grid;
        this._monthView.visible = !open && this._view === 'month';
        this._agendaScroll.visible = !open && this._view === 'agenda';
        this._settingsScroll.visible = open;
        this._viewBtn.label = _(VIEW_NAMES[this._view]);
    }

    _renderStatus() {
        const cals = this._cfg.calendars;
        const errors = cals.filter(c => this._data.get(c.url)?.error).length;
        this._status.text = !cals.length ? _('No calendars') : errors ? `⚠ ${_('%d offline').format(errors)}` : '';
    }

    // ---------- rendering

    _render() {
        if (!this.actor)
            return;
        if (this._settingsOpen) {
            this._renderSettings();
            return;
        }
        this._renderStatus();
        if (this._view === 'month')
            this._renderMonth();
        else if (this._view === 'agenda')
            this._renderAgenda();
        else
            this._renderGrid();
    }

    // Day and week views: an hour grid with one column per day
    _renderGrid() {
        const now = new Date();
        const nDays = this._view === 'day' ? 1 : 7;
        const start = this._day();
        if (nDays === 7)
            start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
        const end = new Date(start);
        end.setDate(end.getDate() + nDays);
        const last = new Date(end.getTime() - 1);
        if (nDays === 1) {
            // TRANSLATORS: day view title, in GLib strftime format (%a short weekday,
            // %b short month, %-d day number). E.g. Spanish: "%a %-d de %b".
            this._title.text = capitalize(gdt(start).format(this._narrow ? '%a %-d' : _('%a, %b %-d')) ?? '');
        } else {
            this._title.text = rangeTitle(start, last, this._narrow);
        }

        const cals = this._cfg.calendars;
        const events = this._collect(start, end);
        const cw = Math.floor((this._inner - GUTTER) / nDays);
        const todayIdx = now >= start && now < end ? Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - start) / DAY_MS) : -1;
        this._showsNow = todayIdx >= 0;

        // day header
        this._daysHeader.destroy_all_children();
        for (let i = 0; i < nDays; i++) {
            const d = new Date(start);
            d.setDate(start.getDate() + i);
            const col = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, width: cw, x: GUTTER + i * cw, y: 0});
            const isToday = i === todayIdx;
            col.add_child(new St.Label({style_class: `wr-wk-dow${isToday ? ' today' : ''}`, text: weekdayShort(d), x_align: Clutter.ActorAlign.CENTER}));
            col.add_child(new St.Label({style_class: `wr-wk-num${isToday ? ' today' : ''}`, text: String(d.getDate()), x_align: Clutter.ActorAlign.CENTER}));
            this._daysHeader.add_child(col);
        }

        // all-day events
        this._allDay.destroy_all_children();
        const allDay = events.filter(e => e.allDay);
        const rowsUsed = [];
        for (const ev of allDay) {
            const a = Math.max(0, Math.floor((ev.start - start) / DAY_MS));
            const b = Math.min(nDays, Math.ceil((ev.end - start) / DAY_MS));
            if (b <= a)
                continue;
            let row = 0;
            while (rowsUsed[row]?.some(([x, y]) => a < y && x < b))
                row++;
            (rowsUsed[row] ??= []).push([a, b]);
            if (row > 2)
                continue;
            this._allDay.add_child(ellipsize(new St.Label({
                style_class: 'wr-wk-allday',
                style: `background-color: ${ev.color}; color: ${textOn(ev.color)};`,
                text: ev.title,
                x: GUTTER + a * cw + 1,
                y: 2 + row * 17,
                width: (b - a) * cw - 3,
                height: 15,
            })));
        }
        const adRows = Math.min(3, rowsUsed.length);
        this._allDay.height = adRows ? adRows * 17 + 4 : 0;
        this._allDay.visible = adRows > 0;

        // hour grid
        this._viewport.destroy_all_children();
        const gridH = 24 * HORA_PX;
        this._viewport.add_child(new St.Widget({width: GUTTER + nDays * cw, height: gridH, x: 0, y: 0}));
        for (let h = 0; h < 24; h++) {
            this._viewport.add_child(new St.Widget({style_class: 'wr-wk-line', x: GUTTER, y: h * HORA_PX, width: nDays * cw, height: 1}));
            if (h > 0) {
                this._viewport.add_child(new St.Label({style_class: 'wr-wk-hour', text: hourLabel(h),
                    x: 0, y: h * HORA_PX - 7, width: GUTTER - 6}));
            }
        }
        for (let i = 0; i <= nDays; i++)
            this._viewport.add_child(new St.Widget({style_class: 'wr-wk-vline', x: GUTTER + i * cw, y: 0, width: 1, height: gridH}));

        // timed events, per day, sharing the width when they overlap
        for (let i = 0; i < nDays; i++) {
            const day0 = new Date(start);
            day0.setDate(start.getDate() + i);
            const day1 = new Date(day0);
            day1.setDate(day0.getDate() + 1);
            const segs = events.filter(e => !e.allDay && e.start < day1 && e.end > day0).map(e => {
                const s = Math.max(e.start, day0), f = Math.min(e.end, day1);
                return {ev: e, top: (s - day0) / 60000, bottom: Math.max((f - day0) / 60000, (s - day0) / 60000 + 20)};
            }).sort((a, b) => a.top - b.top);

            let cluster = [], clusterEnd = -1;
            const flush = () => {
                const lanes = [];
                for (const sg of cluster) {
                    let l = lanes.findIndex(endMin => endMin <= sg.top);
                    if (l < 0) {
                        l = lanes.length;
                        lanes.push(0);
                    }
                    lanes[l] = sg.bottom;
                    sg.lane = l;
                }
                for (const sg of cluster)
                    this._addEventBlock(sg, i, lanes.length, cw);
                cluster = [];
                clusterEnd = -1;
            };
            for (const sg of segs) {
                if (cluster.length && sg.top >= clusterEnd)
                    flush();
                cluster.push(sg);
                clusterEnd = Math.max(clusterEnd, sg.bottom);
            }
            if (cluster.length)
                flush();
        }

        // "now" line
        if (todayIdx >= 0) {
            const y = (now.getHours() * 60 + now.getMinutes()) * HORA_PX / 60;
            this._viewport.add_child(new St.Widget({style_class: 'wr-wk-now', x: GUTTER + todayIdx * cw, y: y - 1, width: cw, height: 2}));
            this._viewport.add_child(new St.Widget({style_class: 'wr-wk-now-dot', x: GUTTER + todayIdx * cw - 5, y: y - 5, width: 10, height: 10}));
        }

        if (!cals.length) {
            this._viewport.add_child(new St.Label({style_class: 'wr-wk-empty',
                text: _('Click ⚙ to add a calendar'), x: GUTTER + 10, y: 8 * HORA_PX + 10}));
        }

        // scroll position: on first render or when the days shown change
        const key = `${this._view}|${start.toDateString()}`;
        if (key !== this._lastKey) {
            this._lastKey = key;
            if (todayIdx >= 0) {
                this._userScrollAt = 0;
                this._follow();
            } else {
                this._scrollTo(7 * HORA_PX);
            }
        }
    }

    // Month view: a grid of days; each shows as many events as fit.
    // Clicking a day opens it in the day view.
    _renderMonth() {
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const day = this._day();
        const first = new Date(day.getFullYear(), day.getMonth(), 1);
        const lead = (first.getDay() + 6) % 7;
        const weeks = Math.ceil((lead + new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate()) / 7);
        const gridStart = new Date(first);
        gridStart.setDate(1 - lead);
        const gridEnd = new Date(gridStart);
        gridEnd.setDate(gridStart.getDate() + 7 * weeks);
        this._title.text = `${monthName(first, this._narrow)} ${first.getFullYear()}`;
        this._showsNow = false;

        const events = this._collect(gridStart, gridEnd);
        const mv = this._monthView;
        mv.destroy_all_children();
        const headH = 16;
        const cellW = Math.floor(this._inner / 7);
        const cellH = Math.floor((this._bodyH - headH) / weeks);
        const chipH = 14;
        const maxChips = Math.max(0, Math.floor((cellH - 24) / chipH));

        for (let i = 0; i < 7; i++) {
            const d = new Date(gridStart);
            d.setDate(gridStart.getDate() + i);
            mv.add_child(new St.Label({style_class: 'wr-wk-dow wr-mo-dow', text: weekdayShort(d),
                x: i * cellW, y: 0, width: cellW}));
        }
        for (let n = 0; n < 7 * weeks; n++) {
            const d0 = new Date(gridStart);
            d0.setDate(gridStart.getDate() + n);
            const d1 = new Date(d0);
            d1.setDate(d0.getDate() + 1);
            const other = d0.getMonth() !== first.getMonth();
            const cell = new St.Button({
                style_class: `wr-mo-cell${other ? ' other' : ''}`,
                can_focus: false,
                x: (n % 7) * cellW + 1,
                y: headH + Math.floor(n / 7) * cellH + 1,
                width: cellW - 2,
                height: cellH - 2,
                clip_to_allocation: true,
            });
            const box = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'wr-mo-box',
                x_expand: true, y_expand: true, y_align: Clutter.ActorAlign.START});
            const isToday = d0.getTime() === today.getTime();
            box.add_child(new St.Label({style_class: `wr-mo-num${isToday ? ' today' : ''}`,
                text: String(d0.getDate()), x_align: Clutter.ActorAlign.CENTER}));
            const dayEvents = events.filter(e => e.start < d1 && e.end > d0)
                .sort((a, b) => b.allDay - a.allDay || a.start - b.start);
            if (maxChips < 2) {
                // small cells: one coloured dot per event
                const dots = new St.BoxLayout({style_class: 'wr-mo-dots', x_align: Clutter.ActorAlign.CENTER});
                for (const ev of dayEvents.slice(0, 4))
                    dots.add_child(new St.Widget({style_class: 'wr-mo-dot', style: `background-color: ${ev.color};`}));
                box.add_child(dots);
            }
            const shown = maxChips < 2 ? 0 : dayEvents.length > maxChips ? maxChips - 1 : dayEvents.length;
            for (const ev of dayEvents.slice(0, shown)) {
                box.add_child(ellipsize(new St.Label({
                    style_class: 'wr-mo-ev',
                    style: `background-color: ${ev.color}; color: ${textOn(ev.color)};`,
                    text: ev.title,
                    width: cellW - 8,
                })));
            }
            if (maxChips >= 2 && dayEvents.length > shown) {
                box.add_child(ellipsize(new St.Label({style_class: 'wr-mo-more',
                    text: _('+%d more').format(dayEvents.length - shown), width: cellW - 8})));
            }
            cell.set_child(box);
            cell.connect('clicked', () => {
                this._anchor = sameDay(d0, new Date()) ? null : d0;
                this._setView('day');
                this._onViewChanged?.(this._view);
            });
            mv.add_child(cell);
        }
    }

    // Agenda view: the next two weeks as a list, day by day
    _renderAgenda() {
        const now = new Date();
        const start = this._day();
        const end = new Date(start);
        end.setDate(end.getDate() + AGENDA_DAYS);
        this._title.text = rangeTitle(start, new Date(end.getTime() - 1), this._narrow);
        this._showsNow = false;

        const events = this._collect(start, end);
        const list = this._agendaList;
        list.destroy_all_children();
        const tomorrow = new Date(now);
        tomorrow.setDate(now.getDate() + 1);
        let any = false;
        for (let i = 0; i < AGENDA_DAYS; i++) {
            const d0 = new Date(start);
            d0.setDate(start.getDate() + i);
            const d1 = new Date(d0);
            d1.setDate(d0.getDate() + 1);
            const dayEvents = events.filter(e => e.start < d1 && e.end > d0)
                .sort((a, b) => b.allDay - a.allDay || a.start - b.start);
            if (!dayEvents.length)
                continue;
            any = true;
            const isToday = sameDay(d0, now);
            // TRANSLATORS: agenda day heading, in GLib strftime format (%A weekday,
            // %B month, %-d day number). E.g. Spanish: "%A %-d de %B".
            let label = capitalize(gdt(d0).format(_('%A, %B %-d')) ?? '');
            if (isToday)
                label = `${_('Today')} · ${label}`;
            else if (sameDay(d0, tomorrow))
                label = `${_('Tomorrow')} · ${label}`;
            const head = new St.Button({style_class: `wr-ag-day${isToday ? ' today' : ''}`, can_focus: false,
                x_align: Clutter.ActorAlign.START});
            head.set_child(ellipsize(new St.Label({text: label})));
            head.connect('clicked', () => {
                this._anchor = isToday ? null : d0;
                this._setView('day');
                this._onViewChanged?.(this._view);
            });
            list.add_child(head);
            for (const ev of dayEvents) {
                const row = new St.BoxLayout({style_class: `wr-ag-row${ev.end <= now ? ' past' : ''}`});
                row.add_child(new St.Widget({style_class: 'wr-ag-dot', style: `background-color: ${ev.color};`,
                    y_align: Clutter.ActorAlign.CENTER}));
                const time = ev.allDay || ev.start < d0 ? _('All day') : `${hhmm(ev.start)} – ${hhmm(ev.end)}`;
                row.add_child(new St.Label({style_class: 'wr-ag-time', text: time, y_align: Clutter.ActorAlign.CENTER}));
                row.add_child(ellipsize(new St.Label({style_class: 'wr-ag-title', text: ev.title, x_expand: true,
                    y_align: Clutter.ActorAlign.CENTER})));
                list.add_child(row);
            }
        }
        if (!any) {
            list.add_child(new St.Label({style_class: 'wr-wk-empty wr-ag-empty',
                text: this._cfg.calendars.length ? _('No events in the next two weeks') : _('Click ⚙ to add a calendar')}));
        }
    }

    // Keeps the "now" line in view (~30% from the top) unless the user
    // scrolled less than a minute ago.
    _follow() {
        if (!this._showsNow || this._settingsOpen || !this._weekView.visible)
            return;
        if (Date.now() - (this._userScrollAt || 0) < 60000)
            return;
        const now = new Date();
        const y = (now.getHours() * 60 + now.getMinutes()) * HORA_PX / 60;
        const page = this._scroll.vadjustment.page_size || (this._height - 120);
        this._scrollTo(Math.max(0, y - page * 0.3));
    }

    _scrollTo(target) {
        const adj = this._scroll.vadjustment;
        if (this._scrollWaitId) {
            adj.disconnect(this._scrollWaitId);
            this._scrollWaitId = 0;
        }
        const apply = () => {
            this._programmatic = true;
            adj.set_value(Math.max(0, Math.min(target, adj.upper - adj.page_size)));
            this._programmatic = false;
        };
        if (adj.page_size > 0 && adj.upper > adj.page_size) {
            apply();
        } else {
            // not allocated yet: wait for the first size change
            this._scrollWaitId = adj.connect('changed', () => {
                if (adj.page_size <= 0 || adj.upper <= adj.page_size)
                    return;
                adj.disconnect(this._scrollWaitId);
                this._scrollWaitId = 0;
                apply();
            });
        }
    }

    _addEventBlock(sg, dayIdx, lanes, cw) {
        const {ev} = sg;
        const laneW = (cw - 3) / lanes;
        const x = GUTTER + dayIdx * cw + 1 + sg.lane * laneW;
        const y = sg.top * HORA_PX / 60 + 1;
        const h = Math.max(16, (sg.bottom - sg.top) * HORA_PX / 60 - 2);
        const fg = textOn(ev.color);
        const block = new St.BoxLayout({
            style_class: 'wr-wk-ev',
            style: `background-color: ${ev.color}; color: ${fg};`,
            orientation: Clutter.Orientation.VERTICAL,
            x, y,
            width: Math.max(8, Math.floor(laneW) - 1),
            height: Math.floor(h),
            clip_to_allocation: true,
        });
        const title = new St.Label({style_class: 'wr-wk-ev-title', text: ev.title});
        title.clutter_text.line_wrap = h >= 34;
        title.clutter_text.line_wrap_mode = Pango.WrapMode.WORD;
        title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        const narrow = laneW < 80;
        const time = ellipsize(new St.Label({style_class: 'wr-wk-ev-time',
            text: narrow ? hhmm(ev.start) : `${hhmm(ev.start)} – ${hhmm(ev.end)}`}));
        // like Google: time first when the block is narrow and tall
        if (h >= 30 && narrow) {
            block.add_child(time);
            block.add_child(title);
        } else {
            block.add_child(title);
            if (h >= 30)
                block.add_child(time);
        }
        this._viewport.add_child(block);
    }

    // ---------- settings: calendars and colours

    _toggleSettings(open = !this._settingsOpen) {
        this._settingsOpen = open;
        this._paletteFor = -1;
        this._confirmRemove = -1;
        if (!open)
            this._stopEditing();
        this._showView();
        this._gear.child.icon_name = open ? 'object-select-symbolic' : 'emblem-system-symbolic';
        this._render();
    }

    _renderSettings() {
        const list = this._settingsList;
        if (this._entry.get_parent())
            this._entry.get_parent().remove_child(this._entry);
        list.destroy_all_children();

        list.add_child(new St.Label({style_class: 'wr-wk-set-title', text: _('Calendars')}));
        if (!this._cfg.calendars.length)
            list.add_child(new St.Label({style_class: 'wr-wk-set-hint', text: _('No calendars yet.')}));

        this._cfg.calendars.forEach((cal, idx) => {
            const d = this._data.get(cal.url);
            const row = new St.BoxLayout({style_class: 'wr-wk-set-row'});
            const dot = new St.Button({style_class: 'wr-wk-dot', style: `background-color: ${cal.color};`,
                can_focus: false, y_align: Clutter.ActorAlign.CENTER});
            dot.connect('clicked', () => {
                this._paletteFor = this._paletteFor === idx ? -1 : idx;
                this._renderSettings();
            });
            const info = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
            info.add_child(ellipsize(new St.Label({style_class: 'wr-wk-set-name',
                text: cal.name || d?.name || _('Unnamed calendar')})));
            const sub = d?.error ? `⚠ ${d.error}` : d?.events ? _('%d events').format(d.events.length) : _('Loading…');
            info.add_child(ellipsize(new St.Label({style_class: `wr-wk-set-sub${d?.error ? ' error' : ''}`, text: sub})));
            const confirm = this._confirmRemove === idx;
            const rm = new St.Button({
                style_class: `wr-wk-rm${confirm ? ' confirm' : ''}`,
                can_focus: false,
                y_align: Clutter.ActorAlign.CENTER,
            });
            if (confirm)
                rm.label = _('Remove?');
            else
                rm.child = new St.Icon({icon_name: 'user-trash-symbolic', icon_size: 14});
            rm.connect('clicked', () => {
                if (this._confirmRemove === idx) {
                    this._cfg.calendars.splice(idx, 1);
                    this._data.delete(cal.url);
                    this._confirmRemove = -1;
                    this._paletteFor = -1;
                    saveConfig(this._cfg);
                } else {
                    this._confirmRemove = idx;
                }
                this._renderSettings();
            });
            row.add_child(dot);
            row.add_child(info);
            row.add_child(rm);
            list.add_child(row);

            if (this._paletteFor === idx) {
                // two rows of 8 swatches, so it fits the widget width
                const pal = new St.BoxLayout({style_class: 'wr-wk-palette-rows', orientation: Clutter.Orientation.VERTICAL});
                let line = null;
                PALETTE.forEach(([colorName, color], n) => {
                    if (n % 8 === 0) {
                        line = new St.BoxLayout({style_class: 'wr-wk-palette'});
                        pal.add_child(line);
                    }
                    const sw = new St.Button({
                        style_class: `wr-wk-swatch${color === cal.color ? ' selected' : ''}`,
                        style: `background-color: ${color};`,
                        can_focus: false,
                        accessible_name: _(colorName),
                    });
                    sw.connect('clicked', () => {
                        cal.color = color;
                        this._paletteFor = -1;
                        saveConfig(this._cfg);
                        this._renderSettings();
                    });
                    line.add_child(sw);
                });
                list.add_child(pal);
            }
        });

        list.add_child(new St.Label({style_class: 'wr-wk-set-title add', text: _('Add calendar')}));
        list.add_child(this._entry);
        const help = new St.Label({style_class: 'wr-wk-set-hint',
            text: _('Google Calendar → Settings → your calendar → Integrate calendar → “Secret address in iCal format”. Any .ics address works. Addresses and colours are stored only on this computer.')});
        help.width = this._settingsW - 16;
        help.clutter_text.line_wrap = true;
        help.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        list.add_child(help);
        if (this._addMsg) {
            list.add_child(ellipsize(new St.Label({style_class: 'wr-wk-set-sub error', text: this._addMsg})));
        }
    }

    _addCalendar() {
        const url = this._entry.text.trim();
        if (!url)
            return;
        this._addMsg = '';
        if (!/^(https?|webcal):\/\//i.test(url)) {
            this._addMsg = _('That doesn’t look like an address (it must start with https://)');
        } else if (this._cfg.calendars.some(c => c.url === url)) {
            this._addMsg = _('That calendar is already added');
        } else {
            const used = new Set(this._cfg.calendars.map(c => c.color));
            const order = NEW_ORDER.map(i => PALETTE[i][1]);
            const color = order.find(c => !used.has(c)) ?? order[0];
            const cal = {url, color, name: ''};
            this._cfg.calendars.push(cal);
            saveConfig(this._cfg);
            this._entry.text = '';
            this._fetch(cal);
        }
        this._renderSettings();
    }

    // ---------- typing mode (grabs the keyboard while the address is typed)

    _startEditing() {
        if (this._grab)
            return;
        const grab = Main.pushModal(this.actor, {actionMode: Shell.ActionMode.NORMAL});
        if (!grab)
            return;
        if (grab.get_seat_state && !(grab.get_seat_state() & Clutter.GrabState.KEYBOARD)) {
            Main.popModal(grab);
            return;
        }
        this._grab = grab;
        this._capId = this.actor.connect('captured-event', (_a, ev) => {
            const type = ev.type();
            if (type === Clutter.EventType.KEY_PRESS && ev.get_key_symbol() === Clutter.KEY_Escape) {
                this._stopEditing();
                return Clutter.EVENT_STOP;
            }
            if (type === Clutter.EventType.BUTTON_PRESS || type === Clutter.EventType.TOUCH_BEGIN) {
                const [x, y] = ev.get_coords();
                const [ax, ay] = this.actor.get_transformed_position();
                const [aw, ah] = this.actor.get_transformed_size();
                if (x < ax || y < ay || x > ax + aw || y > ay + ah) {
                    this._stopEditing();
                    return Clutter.EVENT_STOP;
                }
            }
            return Clutter.EVENT_PROPAGATE;
        });
        global.stage.set_key_focus(this._entry.clutter_text);
    }

    _stopEditing() {
        if (!this._grab)
            return;
        if (this._capId)
            this.actor.disconnect(this._capId);
        this._capId = 0;
        Main.popModal(this._grab);
        this._grab = null;
        if (global.stage.get_key_focus() === this._entry.clutter_text)
            global.stage.set_key_focus(null);
    }

    destroy() {
        this._stopEditing();
        if (this._scrollWaitId)
            this._scroll.vadjustment.disconnect(this._scrollWaitId);
        this._scrollWaitId = 0;
        for (const id of [this._tick, this._refresh]) {
            if (id)
                GLib.source_remove(id);
        }
        this._tick = this._refresh = 0;
        this._entry.destroy();
        this.actor.destroy();
        this.actor = null;
    }
}

// ---------------------------------------------------------------- Spotify

const MPRIS_NAME = 'org.mpris.MediaPlayer2.spotify';

class MusicWidget {
    constructor(session) {
        this._session = session;
        this._proxy = null;
        this._artUrl = null;

        this.actor = new St.BoxLayout({style_class: 'wr-tile wr-music', width: WIDE, height: TILE});

        const artSize = TILE - Math.round(36 * K);
        this._art = new St.Bin({style_class: 'wr-art', width: artSize, height: artSize});
        this._artIcon = new St.Icon({icon_name: 'audio-x-generic-symbolic', icon_size: Math.round(44 * K), style_class: 'wr-art-empty-icon'});
        this._art.set_child(this._artIcon);

        const info = new St.BoxLayout({style_class: 'wr-music-info', orientation: Clutter.Orientation.VERTICAL, y_expand: true,
            width: WIDE - artSize - Math.round(52 * K)});
        this._src = new St.Label({style_class: 'wr-music-src', text: 'SPOTIFY'});
        this._title = ellipsize(new St.Label({style_class: 'wr-music-title', text: 'Spotify'}));
        this._artist = ellipsize(new St.Label({style_class: 'wr-music-artist', text: _('Click to open')}));
        const spacer = new St.Widget({y_expand: true});

        const controls = new St.BoxLayout({style_class: 'wr-music-controls', x_align: Clutter.ActorAlign.START});
        this._prev = this._button('media-skip-backward-symbolic', 'Previous', Math.round(18 * K));
        this._play = this._button('media-playback-start-symbolic', 'PlayPause', Math.round(20 * K), 'wr-btn-play');
        this._next = this._button('media-skip-forward-symbolic', 'Next', Math.round(18 * K));
        controls.add_child(this._prev);
        controls.add_child(this._play);
        controls.add_child(this._next);

        info.add_child(this._src);
        info.add_child(this._title);
        info.add_child(this._artist);
        info.add_child(spacer);
        info.add_child(controls);

        this._artButton = new St.Button({child: this._art, reactive: true, can_focus: false});
        this._artButton.connect('clicked', () => this._openSpotify());

        this.actor.add_child(this._artButton);
        this.actor.add_child(info);

        this._watch = Gio.bus_watch_name(Gio.BusType.SESSION, MPRIS_NAME, Gio.BusNameWatcherFlags.NONE,
            () => this._connect(), () => this._disconnect());
        this._show(null);
    }

    _button(icon, method, size, extra = '') {
        const b = new St.Button({
            style_class: `wr-btn ${extra}`,
            child: new St.Icon({icon_name: icon, icon_size: size}),
            can_focus: false,
        });
        b.connect('clicked', () => {
            if (this._proxy)
                this._proxy.call(method, null, Gio.DBusCallFlags.NONE, -1, null, null);
            else
                this._openSpotify();
        });
        return b;
    }

    _openSpotify() {
        const app = Shell.AppSystem.get_default().lookup_app('com.spotify.Client.desktop') ??
            Shell.AppSystem.get_default().lookup_app('spotify.desktop');
        app?.activate();
    }

    _connect() {
        Gio.DBusProxy.new_for_bus(Gio.BusType.SESSION, Gio.DBusProxyFlags.NONE, null,
            MPRIS_NAME, '/org/mpris/MediaPlayer2', 'org.mpris.MediaPlayer2.Player', null,
            (o, res) => {
                try {
                    this._proxy = Gio.DBusProxy.new_for_bus_finish(res);
                } catch (e) {
                    console.warn(`${LOG} MPRIS: ${e.message}`);
                    return;
                }
                this._propsId = this._proxy.connect('g-properties-changed', () => this._update());
                this._update();
            });
    }

    _disconnect() {
        if (this._proxy && this._propsId)
            this._proxy.disconnect(this._propsId);
        this._proxy = null;
        this._propsId = 0;
        if (this.actor)
            this._show(null);
    }

    _update() {
        if (!this._proxy || !this.actor)
            return;
        const meta = this._proxy.get_cached_property('Metadata')?.recursiveUnpack() ?? {};
        const status = this._proxy.get_cached_property('PlaybackStatus')?.unpack() ?? 'Stopped';
        const artists = meta['xesam:artist'];
        this._show({
            title: meta['xesam:title'] || 'Spotify',
            artist: Array.isArray(artists) ? artists.join(', ') : artists || '',
            art: meta['mpris:artUrl'] || null,
            playing: status === 'Playing',
        });
    }

    _show(state) {
        if (!state) {
            if (this._proxy)
                return;
            this._title.text = 'Spotify';
            this._artist.text = _('Click to open');
            this._setArt(null);
            this._play.child.icon_name = 'media-playback-start-symbolic';
            return;
        }
        this._title.text = state.title;
        this._artist.text = state.artist;
        this._play.child.icon_name = state.playing ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this._setArt(state.art);
    }

    _setArt(url) {
        if (url === this._artUrl)
            return;
        this._artUrl = url;
        if (!url) {
            this._art.style = null;
            this._art.set_child(this._artIcon);
            return;
        }
        const apply = uri => {
            if (this._artUrl !== url || !this.actor)
                return;
            this._art.set_child(null);
            this._art.style = `background-image: url("${uri}");`;
        };
        if (url.startsWith('file://')) {
            apply(url);
            return;
        }
        const path = GLib.build_filenamev([cacheDir(),
            `art-${GLib.compute_checksum_for_string(GLib.ChecksumType.MD5, url, -1)}.jpg`]);
        if (GLib.file_test(path, GLib.FileTest.EXISTS)) {
            apply(fileUri(path));
            return;
        }
        const msg = Soup.Message.new('GET', url);
        if (!msg)
            return;
        this._session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null, (s, res) => {
            try {
                const bytes = s.send_and_read_finish(res);
                if (msg.get_status() !== 200)
                    throw new Error(`HTTP ${msg.get_status()}`);
                GLib.file_set_contents(path, bytes.get_data());
                apply(fileUri(path));
            } catch (e) {
                console.warn(`${LOG} cover art: ${e.message}`);
            }
        });
    }

    destroy() {
        if (this._watch)
            Gio.bus_unwatch_name(this._watch);
        this._watch = 0;
        this._disconnect();
        this.actor.destroy();
        this.actor = null;
    }
}

// ---------------------------------------------------------------- Photos

class PhotoWidget {
    constructor(albumDir, seconds) {
        this._dir = albumDir;
        this._photos = [];
        this._index = -1;
        this._front = 0;

        this._stack = new St.Widget({layout_manager: new Clutter.BinLayout(), width: TILE, height: TILE});
        this._layers = [0, 1].map(() => {
            const l = new St.Bin({style_class: 'wr-photo-layer', width: TILE, height: TILE, opacity: 0});
            this._stack.add_child(l);
            return l;
        });
        this._empty = new St.Label({
            style_class: 'wr-photo-empty',
            text: _('Add photos to\n%s').format(GLib.path_get_basename(albumDir)),
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._stack.add_child(this._empty);

        this.actor = new St.Button({style_class: 'wr-tile wr-photo', child: this._stack, can_focus: false, width: TILE, height: TILE});
        this.actor.connect('clicked', () => this._next());

        this._scan();
        this._next();
        const secs = Math.max(3, seconds || 60);
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, secs, () => {
            this._next();
            return GLib.SOURCE_CONTINUE;
        });
        this._rescan = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 120, () => {
            this._scan();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _scan() {
        const dir = Gio.File.new_for_path(this._dir);
        const found = [];
        try {
            const en = dir.enumerate_children('standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
            let info;
            while ((info = en.next_file(null))) {
                if (info.get_file_type() === Gio.FileType.REGULAR && IMG_EXT.test(info.get_name()))
                    found.push(dir.get_child(info.get_name()).get_path());
            }
            en.close(null);
        } catch (e) {
            if (!dir.query_exists(null))
                GLib.mkdir_with_parents(this._dir, 0o755);
        }
        found.sort();
        if (found.join('\n') !== this._photos.join('\n')) {
            this._photos = found;
            this._order = [...found.keys()];
            for (let i = this._order.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [this._order[i], this._order[j]] = [this._order[j], this._order[i]];
            }
            this._index = -1;
        }
        this._empty.visible = this._photos.length === 0;
    }

    _thumb(path) {
        // croppable thumbnail ~2x the widget size, with EXIF orientation applied
        try {
            const st = Gio.File.new_for_path(path).query_info('time::modified', Gio.FileQueryInfoFlags.NONE, null);
            const key = GLib.compute_checksum_for_string(GLib.ChecksumType.MD5,
                `${path}|${st.get_attribute_uint64('time::modified')}`, -1);
            const out = GLib.build_filenamev([cacheDir(), `photo-${key}.jpg`]);
            if (GLib.file_test(out, GLib.FileTest.EXISTS))
                return out;
            let pb = GdkPixbuf.Pixbuf.new_from_file(path);
            pb = pb.apply_embedded_orientation() ?? pb;
            const target = TILE * 2;
            const sc = target / Math.min(pb.get_width(), pb.get_height());
            if (sc < 1)
                pb = pb.scale_simple(Math.round(pb.get_width() * sc), Math.round(pb.get_height() * sc), GdkPixbuf.InterpType.BILINEAR);
            pb.savev(out, 'jpeg', ['quality'], ['90']);
            return out;
        } catch (e) {
            console.warn(`${LOG} photo ${path}: ${e.message}`);
            return null;
        }
    }

    _next() {
        if (!this._photos.length || !this.actor)
            return;
        for (let tries = 0; tries < this._photos.length; tries++) {
            this._index = (this._index + 1) % this._photos.length;
            const thumb = this._thumb(this._photos[this._order[this._index]]);
            if (!thumb)
                continue;
            const cur = this._layers[this._front];
            const nxt = this._layers[this._front ^ 1];
            nxt.style = bgStyle(thumb);
            nxt.opacity = 0;
            this._stack.set_child_above_sibling(nxt, cur);
            nxt.ease({opacity: 255, duration: 1200, mode: Clutter.AnimationMode.EASE_IN_OUT_QUAD});
            this._front ^= 1;
            return;
        }
    }

    destroy() {
        for (const id of [this._timer, this._rescan]) {
            if (id)
                GLib.source_remove(id);
        }
        this._timer = this._rescan = 0;
        this.actor.destroy();
        this.actor = null;
    }
}

// ---------------------------------------------------------------- To-do list

function todoPath() {
    return GLib.build_filenamev([configDir(), 'todos.json']);
}

function loadTodos() {
    try {
        const [, bytes] = GLib.file_get_contents(todoPath());
        const list = JSON.parse(decoder.decode(bytes));
        return Array.isArray(list) ? list.filter(t => t && typeof t.text === 'string') : [];
    } catch {
        return [];
    }
}

function saveTodos(list) {
    GLib.mkdir_with_parents(configDir(), 0o755);
    const data = list.map(t => ({text: t.text, created: t.created}));
    // file_set_contents writes atomically (temp file + rename)
    GLib.file_set_contents(todoPath(), `${JSON.stringify(data, null, 2)}\n`);
}

class TodoWidget {
    constructor() {
        this._todos = loadTodos().map(t => ({...t, done: false}));
        this._grab = null;

        this.actor = new St.BoxLayout({
            style_class: 'wr-tile wr-todo',
            orientation: Clutter.Orientation.VERTICAL,
            width: Math.round(TILE * 1.5),
            height: Math.round(TILE * 1.5),
            reactive: true,
        });

        const header = new St.BoxLayout({style_class: 'wr-todo-header'});
        header.add_child(new St.Label({style_class: 'wr-todo-title', text: _('To-do'),
            x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        this._count = new St.Label({style_class: 'wr-todo-count', y_align: Clutter.ActorAlign.CENTER});
        header.add_child(this._count);

        this._list = new St.BoxLayout({style_class: 'wr-todo-list', orientation: Clutter.Orientation.VERTICAL});
        this._scroll = new St.ScrollView({
            style_class: 'wr-todo-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            x_expand: true,
            y_expand: true,
            overlay_scrollbars: true,
        });
        this._scroll.set_child(this._list);
        autoHideScrollbar(this._scroll);

        this._entry = new St.Entry({
            style_class: 'wr-todo-entry',
            hint_text: _('Add a task…'),
            can_focus: true,
            x_expand: true,
        });
        this._entry.clutter_text.max_length = 200;
        // the + button adds the text, or focuses the field when empty
        this._entry.set_primary_icon(new St.Icon({icon_name: 'list-add-symbolic', icon_size: 16,
            style_class: 'wr-todo-add'}));
        this._entry.connect('primary-icon-clicked', () => {
            if (this._entry.text.trim())
                this._addFromEntry();
            else
                global.stage.set_key_focus(this._entry.clutter_text);
        });
        // clicking focuses the field, which starts typing mode
        this._entry.clutter_text.connect('key-focus-in', () => {
            if (!this._grab)
                GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                    if (this.actor)
                        this._startEditing();
                    return GLib.SOURCE_REMOVE;
                });
        });
        this._entry.clutter_text.connect('activate', () => this._addFromEntry());

        this.actor.add_child(header);
        this.actor.add_child(this._scroll);
        this.actor.add_child(this._entry);

        this._render();
    }

    _startEditing() {
        if (this._grab)
            return;
        const grab = Main.pushModal(this.actor, {actionMode: Shell.ActionMode.NORMAL});
        if (!grab)
            return;
        // pushModal may return a failed grab (e.g. another app holds it)
        if (grab.get_seat_state && !(grab.get_seat_state() & Clutter.GrabState.KEYBOARD)) {
            Main.popModal(grab);
            return;
        }
        this._grab = grab;
        this.actor.add_style_pseudo_class('editing');
        this._capId = this.actor.connect('captured-event', (_a, ev) => this._onCaptured(ev));
        global.stage.set_key_focus(this._entry.clutter_text);
    }

    _stopEditing() {
        if (!this._grab)
            return;
        if (this._capId)
            this.actor.disconnect(this._capId);
        this._capId = 0;
        Main.popModal(this._grab);
        this._grab = null;
        this.actor.remove_style_pseudo_class('editing');
        if (global.stage.get_key_focus() === this._entry.clutter_text)
            global.stage.set_key_focus(null);
    }

    _onCaptured(ev) {
        const type = ev.type();
        if (type === Clutter.EventType.KEY_PRESS && ev.get_key_symbol() === Clutter.KEY_Escape) {
            this._entry.text = '';
            this._stopEditing();
            return Clutter.EVENT_STOP;
        }
        if (type === Clutter.EventType.BUTTON_PRESS || type === Clutter.EventType.TOUCH_BEGIN) {
            const [x, y] = ev.get_coords();
            const [ax, ay] = this.actor.get_transformed_position();
            const [aw, ah] = this.actor.get_transformed_size();
            if (x < ax || y < ay || x > ax + aw || y > ay + ah) {
                this._stopEditing();
                return Clutter.EVENT_STOP;
            }
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _addFromEntry() {
        const text = this._entry.text.trim();
        if (!text)
            return;
        this._todos.push({text, created: new Date().toISOString(), done: false});
        this._entry.text = '';
        this._save();
        this._render();
        // scroll down to the new task
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            const adj = this._scroll.vadjustment;
            adj?.set_value(adj.upper);
            return GLib.SOURCE_REMOVE;
        });
    }

    _save() {
        try {
            saveTodos(this._todos.filter(t => !t.done));
        } catch (e) {
            console.error(`${LOG} could not save to-dos: ${e.message}`);
        }
    }

    _toggle(todo) {
        todo.done = !todo.done;
        if (todo._timer) {
            GLib.source_remove(todo._timer);
            todo._timer = 0;
        }
        if (todo.done) {
            // a moment to undo; then it is really removed
            todo._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
                todo._timer = 0;
                const row = todo._row;
                const finish = () => {
                    this._todos = this._todos.filter(t => t !== todo);
                    this._save();
                    if (this.actor)
                        this._render();
                };
                if (row && !row.is_finalized?.())
                    row.ease({opacity: 0, duration: 250, mode: Clutter.AnimationMode.EASE_OUT_QUAD, onComplete: finish});
                else
                    finish();
                return GLib.SOURCE_REMOVE;
            });
        }
        this._save();
        this._render();
    }

    _render() {
        this._list.destroy_all_children();
        const pending = this._todos.filter(t => !t.done).length;
        this._count.text = String(pending);

        if (!this._todos.length) {
            this._list.add_child(new St.Label({style_class: 'wr-todo-empty', text: _('Nothing to do')}));
            return;
        }
        const textWidth = Math.round(TILE * 1.5) - 2 * 18 - 30;
        for (const todo of this._todos) {
            const row = new St.BoxLayout({style_class: `wr-todo-row${todo.done ? ' wr-todo-done' : ''}`});
            const check = new St.Button({
                style_class: `wr-todo-check${todo.done ? ' checked' : ''}`,
                can_focus: false,
                y_align: Clutter.ActorAlign.CENTER,
            });
            if (todo.done)
                check.set_child(new St.Icon({icon_name: 'object-select-symbolic', icon_size: 12}));
            check.connect('clicked', () => this._toggle(todo));
            const label = new St.Label({style_class: 'wr-todo-text', text: todo.text, width: textWidth,
                y_align: Clutter.ActorAlign.CENTER});
            label.clutter_text.line_wrap = true;
            label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
            label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
            row.add_child(check);
            row.add_child(label);
            todo._row = row;
            this._list.add_child(row);
        }
    }

    destroy() {
        this._stopEditing();
        for (const t of this._todos) {
            if (t._timer)
                GLib.source_remove(t._timer);
        }
        // tasks checked but still waiting for removal are removed now
        this._save();
        this.actor.destroy();
        this.actor = null;
    }
}

// ---------------------------------------------------------------- Extension

// Turns the active theme into the accent-dependent part of the stylesheet
function themeCss(accent, light) {
    const [r, g, b] = hexToRgb(accent);
    const [tr, tg, tb] = hexToRgb(mix('#160e14', accent, 0.06));
    return `
.wr-tile { background-color: rgba(${tr}, ${tg}, ${tb}, 0.58); }
.wr-music-src, .wr-todo-title, .wr-todo-add, .wr-wk-dow.today, .wr-wk-set-title, .wr-dclock-day, .wr-ag-day.today { color: ${light}; }
.wr-btn-play, .wr-todo-check.checked, .wr-wk-num.today, .wr-mo-num.today { background-color: ${accent}; }
.wr-btn-play:hover { background-color: ${mix(accent, '#ffffff', 0.12)}; }
.wr-todo-check { border: 2px solid ${accent}; }
.wr-todo-check:hover { background-color: rgba(${r}, ${g}, ${b}, 0.3); }
.wr-todo-entry { caret-color: ${light}; selection-background-color: ${accent}; }
.wr-todo-add:hover { color: #ffffff; }
`;
}

export default class DeskWidgets extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._session = new Soup.Session({timeout: 20});

        this._loadThemeCss();
        this._build();

        this._settingsId = this._settings.connect('changed', (_s, key) => {
            // switching the calendar view doesn't need to rebuild everything
            if (key === 'calendar-view')
                this._cal?.setView(this._settings.get_string(key));
            else
                this._queueRebuild();
        });
        this._ifaceId = this._iface.connect('changed', (_s, key) => {
            if (key === 'clock-format' || (key === 'accent-color' && this._settings.get_string('theme') === 'system'))
                this._queueRebuild();
        });
        // a new shell theme drops our generated stylesheet: load it again.
        // Loading or unloading a stylesheet also emits 'changed', so ignore
        // our own changes (otherwise this loops forever and freezes the shell).
        this._themeCtx = St.ThemeContext.get_for_stage(global.stage);
        this._themeCtxId = this._themeCtx.connect('changed', () => {
            if (!this._loadingCss)
                this._loadThemeCss();
        });
        this._monitorsId = Main.layoutManager.connect('monitors-changed', () => this._place());
    }

    disable() {
        if (this._rebuildId)
            GLib.source_remove(this._rebuildId);
        this._rebuildId = 0;
        if (this._settingsId)
            this._settings.disconnect(this._settingsId);
        if (this._ifaceId)
            this._iface.disconnect(this._ifaceId);
        if (this._themeCtxId)
            this._themeCtx.disconnect(this._themeCtxId);
        if (this._monitorsId)
            Main.layoutManager.disconnect(this._monitorsId);
        this._settingsId = this._ifaceId = this._themeCtxId = this._monitorsId = 0;

        this._destroyWidgets();
        this._unloadThemeCss();
        this._session?.abort();
        this._session = null;
        this._settings = this._iface = this._themeCtx = null;
    }

    // ---------- theme

    _accent() {
        const theme = this._settings.get_string('theme');
        if (theme === 'custom') {
            const c = this._settings.get_string('custom-color');
            if (/^#[0-9a-f]{6}$/i.test(c))
                return {accent: c.toLowerCase(), light: mix(c, '#ffffff', 0.4)};
        } else if (theme === 'system') {
            const name = this._iface.settings_schema.has_key('accent-color')
                ? this._iface.get_string('accent-color') : 'blue';
            const c = SYSTEM_ACCENTS[name] ?? SYSTEM_ACCENTS.blue;
            return {accent: c, light: mix(c, '#ffffff', 0.4)};
        }
        return THEMES[theme] ?? THEMES.pink;
    }

    // Loads the accent stylesheet; does nothing if the colour and the shell
    // theme are the same as last time (restyling the whole shell is costly).
    _loadThemeCss() {
        const {accent, light} = this._accent();
        const theme = St.ThemeContext.get_for_stage(global.stage).get_theme();
        ACCENT = accent;
        if (accent === this._cssAccent && theme === this._cssTheme)
            return;
        this._loadingCss = true;
        try {
            // GNOME copies extension stylesheets into a new shell theme, so remove
            // every copy of ours before adding the new colours
            this._removeThemeCss(theme);
            if (this._cssTheme && this._cssTheme !== theme)
                this._removeThemeCss(this._cssTheme);
            const path = GLib.build_filenamev([cacheDir(), `theme-${accent.slice(1)}.css`]);
            GLib.file_set_contents(path, themeCss(accent, light));
            this._cssFile = Gio.File.new_for_path(path);
            this._cssTheme = theme;
            this._cssAccent = accent;
            theme.load_stylesheet(this._cssFile);
        } catch (e) {
            console.error(`${LOG} theme: ${e.message}`);
        } finally {
            this._loadingCss = false;
        }
    }

    _unloadThemeCss() {
        const theme = St.ThemeContext.get_for_stage(global.stage).get_theme();
        this._removeThemeCss(theme);
        if (this._cssTheme && this._cssTheme !== theme)
            this._removeThemeCss(this._cssTheme);
        this._cssFile = this._cssTheme = this._cssAccent = null;
    }

    // unloads all our generated theme-*.css files from a shell theme
    _removeThemeCss(theme) {
        const prefix = GLib.build_filenamev([cacheDir(), 'theme-']);
        for (let guard = 0; guard < 20; guard++) {
            const ours = theme.get_custom_stylesheets().filter(f => f.get_path()?.startsWith(prefix));
            if (!ours.length)
                return;
            ours.forEach(f => theme.unload_stylesheet(f));
        }
    }

    // ---------- widgets

    _queueRebuild() {
        if (this._rebuildId)
            GLib.source_remove(this._rebuildId);
        this._rebuildId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            this._rebuildId = 0;
            this._destroyWidgets();
            this._loadThemeCss();
            this._build();
            return GLib.SOURCE_REMOVE;
        });
    }

    _photoFolder() {
        const custom = this._settings.get_string('photo-folder');
        if (custom)
            return custom;
        const pics = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES) ?? GLib.get_home_dir();
        return GLib.build_filenamev([pics, _('Album')]);
    }

    _build() {
        const s = this._settings;
        setTileSize(s.get_int('tile-size'));
        CLOCK_12H = this._iface.get_string('clock-format') === '12h';
        this._cfg = loadConfig();

        if (s.get_boolean('show-clock')) {
            this._clock = s.get_string('clock-style') === 'digital'
                ? new DigitalClockWidget() : new ClockWidget();
        }
        if (s.get_boolean('show-calendar'))
            this._cal = new CalendarWidget(this._cfg, this._session, WIDE, TILE * 2 + GAP,
                s.get_string('calendar-view'), view => s.set_string('calendar-view', view));
        if (s.get_boolean('show-music'))
            this._music = new MusicWidget(this._session);
        if (s.get_boolean('show-photos'))
            this._photo = new PhotoWidget(this._photoFolder(), s.get_int('photo-seconds'));
        if (s.get_boolean('show-todo'))
            this._todo = new TodoWidget();

        // [ Spotify        ] [            ]
        // [ Clock ][ Photos ] [  Calendar  ]
        this._root = new St.BoxLayout({style_class: 'wr-row'});
        const left = new St.BoxLayout({style_class: 'wr-root', orientation: Clutter.Orientation.VERTICAL});
        const small = new St.BoxLayout({style_class: 'wr-row'});
        if (this._clock)
            small.add_child(this._clock.actor);
        if (this._photo)
            small.add_child(this._photo.actor);
        if (this._music)
            left.add_child(this._music.actor);
        if (small.get_n_children())
            left.add_child(small);
        if (left.get_n_children())
            this._root.add_child(left);
        if (this._cal)
            this._root.add_child(this._cal.actor);

        const bg = Main.layoutManager._backgroundGroup;
        bg.add_child(this._root);
        if (this._todo)
            bg.add_child(this._todo.actor);
        // keep the widgets above the wallpaper when backgrounds are recreated
        this._childAddedId = bg.connect('child-added', (_g, child) => {
            if (child === this._root || child === this._todo?.actor)
                return;
            bg.set_child_above_sibling(this._root, null);
            if (this._todo)
                bg.set_child_above_sibling(this._todo.actor, null);
        });
        this._place();
    }

    _destroyWidgets() {
        if (this._childAddedId)
            Main.layoutManager._backgroundGroup.disconnect(this._childAddedId);
        this._childAddedId = 0;
        for (const w of [this._todo, this._clock, this._cal, this._music, this._photo])
            w?.destroy();
        this._todo = this._clock = this._cal = this._music = this._photo = null;
        this._root?.destroy();
        this._root = null;
        this._cfg = null;
    }

    _place() {
        const m = Main.layoutManager.primaryMonitor;
        if (!m || !this._root)
            return;
        const panelH = Main.layoutManager.panelBox?.height || 30;
        this._root.set_position(m.x + 24, m.y + panelH + 18);
        const bg = Main.layoutManager._backgroundGroup;
        bg.set_child_above_sibling(this._root, null);
        if (this._todo?.actor) {
            const tw = this._todo.actor.width, th = this._todo.actor.height;
            this._todo.actor.set_position(m.x + m.width - tw - 24, m.y + m.height - th - 24);
            bg.set_child_above_sibling(this._todo.actor, null);
        }
    }
}
