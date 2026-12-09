# Changelog

## 5

- New: calendar views. Switch between day, week, month and agenda with the new button on the calendar, or in Settings → Appearance → Calendar view. The calendar remembers your choice.
- Month view: click a day to open it. On small widgets, days show coloured dots instead of event names.
- Small widgets: shorter calendar titles so they are not cut off.

## 4

- New: digital clock style (weekday, time and date in your language; 12 h or 24 h). Choose it in Settings → Appearance → Clock style.

## 3

- Fixed: changing the theme, widget size or any other setting froze the desktop until a reboot.
- Fixed: after switching between light and dark style, a new theme colour was not applied.
- Settings now apply instantly without restyling the shell when the colour has not changed.

## 2

- Calendar: monthly rules by weekday (e.g. 2nd Tuesday, last Friday), BYMONTHDAY and BYSETPOS.
- Calendar: events on the 31st skip shorter months; February 29 repeats only in leap years.
- Calendar: yearly rules with BYMONTH and BYDAY (e.g. 4th Thursday of November).
- Calendar: events with a time zone (TZID) show at the right local time, also across daylight saving changes.
- Screenshots use plain colour images.

## 1 — first public version

- Analog clock that follows the theme colour.
- Google Calendar-style week calendar:
  - several iCal calendars, each with its own colour (16-colour palette);
  - a "now" line that the view follows through the day;
  - all-day events, recurring events (daily, weekly, monthly, yearly; exceptions and moved instances);
  - warnings for calendars that cannot be loaded.
- Spotify widget with cover art and playback controls (MPRIS).
- Photo album slideshow of any folder.
- To-do list that keeps tasks until they are checked off.
- Colour themes: Pink, Blue, Green, Purple, Orange, Graphite, system accent colour and custom colour.
- Preferences window: theme, size, visible widgets, photo folder and interval.
- English and Spanish; localised dates; 12 h / 24 h time following GNOME.
- Private data stored only locally (`~/.config/desk-widgets`, calendars file is 0600).
