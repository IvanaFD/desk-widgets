// SPDX-License-Identifier: GPL-3.0-or-later
// Preferences window: colour theme, size, visible widgets and photo album.

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {THEMES} from './themes.js';

// /home/name/x → ~/x
function tildePath(path) {
    const home = GLib.get_home_dir();
    return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

export default class DeskWidgetsPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window._settings = settings; // keep alive while the window is open
        window.set_default_size(620, 640);

        window.add(this._appearancePage(settings, window));
        window.add(this._widgetsPage(settings));
    }

    // ---------- Appearance

    _appearancePage(settings, window) {
        const page = new Adw.PreferencesPage({title: _('Appearance'), icon_name: 'applications-graphics-symbolic'});

        const group = new Adw.PreferencesGroup({
            title: _('Colours'),
            description: _('Accent used for buttons, today’s date, check boxes and titles.'),
        });
        page.add(group);

        const themes = [
            ['pink', _('Pink')], ['blue', _('Blue')], ['green', _('Green')], ['purple', _('Purple')],
            ['orange', _('Orange')], ['graphite', _('Graphite')],
            ['system', _('System accent colour')], ['custom', _('Custom colour')],
        ];
        const themeRow = new Adw.ComboRow({
            title: _('Theme'),
            model: Gtk.StringList.new(themes.map(([, label]) => label)),
        });
        const current = themes.findIndex(([id]) => id === settings.get_string('theme'));
        themeRow.selected = Math.max(0, current);
        themeRow.connect('notify::selected', () => settings.set_string('theme', themes[themeRow.selected][0]));
        group.add(themeRow);

        // colour swatch preview for each preset
        const preview = new Gtk.DrawingArea({content_width: 22, content_height: 22, valign: Gtk.Align.CENTER});
        preview.set_draw_func((_a, cr, w, h) => {
            const id = settings.get_string('theme');
            const hex = THEMES[id]?.accent ?? (id === 'custom' ? settings.get_string('custom-color') : null);
            if (!hex)
                return;
            const c = new Gdk.RGBA();
            c.parse(hex);
            cr.arc(w / 2, h / 2, Math.min(w, h) / 2, 0, 2 * Math.PI);
            cr.setSourceRGBA(c.red, c.green, c.blue, 1);
            cr.fill();
        });
        themeRow.add_suffix(preview);

        const colorRow = new Adw.ActionRow({title: _('Custom colour'), subtitle: _('Pick any colour')});
        const colorButton = new Gtk.ColorDialogButton({
            dialog: new Gtk.ColorDialog({with_alpha: false}),
            valign: Gtk.Align.CENTER,
        });
        const rgba = new Gdk.RGBA();
        rgba.parse(settings.get_string('custom-color'));
        colorButton.rgba = rgba;
        colorButton.connect('notify::rgba', () => {
            const c = colorButton.rgba;
            const hex = `#${[c.red, c.green, c.blue].map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
            if (hex !== settings.get_string('custom-color'))
                settings.set_string('custom-color', hex);
        });
        colorRow.add_suffix(colorButton);
        colorRow.activatable_widget = colorButton;
        group.add(colorRow);

        const sync = () => {
            colorRow.visible = settings.get_string('theme') === 'custom';
            preview.visible = settings.get_string('theme') !== 'system';
            preview.queue_draw();
        };
        settings.connect('changed::theme', sync);
        settings.connect('changed::custom-color', sync);
        sync();

        const clockGroup = new Adw.PreferencesGroup({title: _('Clock')});
        page.add(clockGroup);
        const styles = [['analog', _('Analog')], ['digital', _('Digital')]];
        const styleRow = new Adw.ComboRow({
            title: _('Clock style'),
            model: Gtk.StringList.new(styles.map(([, label]) => label)),
        });
        styleRow.selected = Math.max(0, styles.findIndex(([id]) => id === settings.get_string('clock-style')));
        styleRow.connect('notify::selected', () => settings.set_string('clock-style', styles[styleRow.selected][0]));
        clockGroup.add(styleRow);

        const calGroup = new Adw.PreferencesGroup({title: _('Calendar')});
        page.add(calGroup);
        const views = [['day', _('Day')], ['week', _('Week')], ['month', _('Month')], ['agenda', _('Agenda')]];
        const viewRow = new Adw.ComboRow({
            title: _('Calendar view'),
            subtitle: _('You can also switch it from the button on the calendar'),
            model: Gtk.StringList.new(views.map(([, label]) => label)),
        });
        const syncView = () => {
            const i = views.findIndex(([id]) => id === settings.get_string('calendar-view'));
            if (i >= 0 && viewRow.selected !== i)
                viewRow.selected = i;
        };
        syncView();
        viewRow.connect('notify::selected', () => settings.set_string('calendar-view', views[viewRow.selected][0]));
        // the widget's button changes it too: keep this row in step
        const viewId = settings.connect('changed::calendar-view', syncView);
        window.connect('close-request', () => settings.disconnect(viewId));
        calGroup.add(viewRow);

        const sizeGroup = new Adw.PreferencesGroup({title: _('Size')});
        page.add(sizeGroup);
        const size = new Adw.SpinRow({
            title: _('Widget size'),
            subtitle: _('Width of a small widget, in pixels'),
            adjustment: new Gtk.Adjustment({lower: 160, upper: 320, step_increment: 10, page_increment: 20}),
        });
        settings.bind('tile-size', size, 'value', Gio.SettingsBindFlags.DEFAULT);
        sizeGroup.add(size);

        return page;
    }

    // ---------- Widgets

    _widgetsPage(settings) {
        const page = new Adw.PreferencesPage({title: _('Widgets'), icon_name: 'view-grid-symbolic'});

        const shown = new Adw.PreferencesGroup({title: _('Visible widgets')});
        page.add(shown);
        for (const [key, title, subtitle] of [
            ['show-clock', _('Clock'), _('Analog or digital clock')],
            ['show-calendar', _('Calendar'), _('Day, week, month or agenda view of your iCal / Google calendars')],
            ['show-music', _('Spotify'), _('Now playing, with playback controls')],
            ['show-photos', _('Photos'), _('Slideshow of a folder')],
            ['show-todo', _('To-do'), _('A checklist in the bottom-right corner')],
        ]) {
            const row = new Adw.SwitchRow({title, subtitle});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            shown.add(row);
        }

        const photos = new Adw.PreferencesGroup({title: _('Photo album')});
        page.add(photos);

        const folderRow = new Adw.ActionRow({title: _('Folder')});
        const showFolder = () => {
            const f = settings.get_string('photo-folder');
            folderRow.subtitle = f ? tildePath(f) : _('Pictures/Album (default)');
        };
        settings.connect('changed::photo-folder', showFolder);
        showFolder();

        const choose = new Gtk.Button({label: _('Choose…'), valign: Gtk.Align.CENTER});
        choose.connect('clicked', () => {
            const dialog = new Gtk.FileDialog({title: _('Choose the photo folder'), modal: true});
            const f = settings.get_string('photo-folder');
            if (f)
                dialog.initial_folder = Gio.File.new_for_path(f);
            dialog.select_folder(page.get_root(), null, (_d, res) => {
                try {
                    const file = dialog.select_folder_finish(res);
                    if (file?.get_path())
                        settings.set_string('photo-folder', file.get_path());
                } catch (e) {
                    if (!e.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                        console.warn(e.message);
                }
            });
        });
        const reset = new Gtk.Button({
            icon_name: 'edit-undo-symbolic',
            tooltip_text: _('Use the default folder'),
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        reset.connect('clicked', () => settings.reset('photo-folder'));
        folderRow.add_suffix(reset);
        folderRow.add_suffix(choose);
        photos.add(folderRow);

        const secs = new Adw.SpinRow({
            title: _('Change photo every'),
            subtitle: _('Seconds'),
            adjustment: new Gtk.Adjustment({lower: 5, upper: 3600, step_increment: 5, page_increment: 60}),
        });
        settings.bind('photo-seconds', secs, 'value', Gio.SettingsBindFlags.DEFAULT);
        photos.add(secs);

        const privacy = new Adw.PreferencesGroup({
            title: _('Your data'),
            description: _('Calendar addresses and to-dos are stored only on this computer, in %s. Calendars are added from the ⚙ button on the calendar widget.')
                .format(tildePath(GLib.build_filenamev([GLib.get_user_config_dir(), 'desk-widgets']))),
        });
        page.add(privacy);

        return page;
    }
}
