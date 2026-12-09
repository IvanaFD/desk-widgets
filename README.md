# Desk Widgets

Desktop widgets for GNOME Shell: an analog or digital clock, a Google Calendar-style calendar (day, week, month or agenda), Spotify controls, a photo album and a to-do list, with colour themes.

**[English](#english)** · **[Español](#español)**

![Desk Widgets on the desktop](docs/hero.jpg)

---

## English

### Features

- **Clock**: analog or digital. The analog second hand and the digital weekday use your theme colour.
- **Calendar**: Google Calendar-style, with four views: **day**, **week**, **month** and **agenda** (the next two weeks as a list). Day and week have coloured event blocks and a red "now" line that stays in view as the day goes by. You can still scroll back or ahead, and a minute after you stop it returns to now.
- **Multiple calendars**: add any iCal (`.ics`) address (Google, Outlook, Nextcloud, iCloud…) and give each one its own colour.
- **Spotify**: song, artist, cover art and playback controls. Click the cover to open Spotify.
- **Photo album**: slideshow of a folder with a soft crossfade. Click to skip to the next photo.
- **To-do list**: tasks stay until you check them off, and you have a moment to undo.
- **Colour themes**: six built-in themes, your system accent colour, or any colour you like.
- **Your language**: English and Spanish, with month and day names in your system language and 12 h or 24 h time following your GNOME clock setting.

### Themes

Pink, Blue, Green, Purple, Orange and Graphite, plus **System accent colour** and **Custom colour**.

![Themes](docs/themes.jpg)

### Clock styles

Analog or digital, chosen in the settings. The digital clock shows the weekday, the time and the date in your language, in 12 h or 24 h format.

![Analog and digital clocks](docs/clocks.jpg)

### Settings

Open **Extensions → Desk Widgets → ⚙ Settings**.

| Appearance | Widgets |
|---|---|
| ![Appearance settings](docs/prefs-appearance.jpg) | ![Widgets settings](docs/prefs-widgets.jpg) |

- **Appearance**: theme, custom colour, clock style, calendar view and widget size.
- **Widgets**: choose which widgets are shown, the photo folder (default `Pictures/Album`) and how often photos change.

### Calendar views

Click the view button (**Week**) on the calendar to switch between **Day → Week → Month → Agenda**, or choose it in the settings. The calendar remembers your choice. In the month view, click a day to open it, and the arrows move by day, week, month or two weeks depending on the view.

![Day, month and agenda views](docs/calendar-views.jpg)

### Calendars

Click **⚙** on the calendar widget to manage calendars.

| Your calendars | Pick a colour | Add a calendar |
|---|---|---|
| ![Calendar list](docs/cal-settings.jpg) | ![Colour palette](docs/cal-palette.jpg) | ![Adding a calendar](docs/cal-add.jpg) |

- Click a calendar's **dot** to change its colour.
- Click the **trash** icon twice to remove a calendar.
- If an address stops working, the calendar shows a ⚠ warning and the header counts calendars offline.

#### Adding a Google calendar

1. Open [Google Calendar](https://calendar.google.com) on the web → ⚙ **Settings** → click your calendar on the left.
2. Under **Integrate calendar**, copy the **Secret address in iCal format**. The *public* address only works if the calendar is public.
3. Click **⚙** on the calendar widget, paste the address and press **Enter** (or click **+**).

Events you add in Google Calendar show up in the widget, which refreshes every 5 minutes. Google may take a while to publish changes; click **⟳** to refresh right away.

> **Keep the secret address private.** It gives read access to your calendar. Desk Widgets stores it only on your computer, in a file only you can read.

### To-do list

![To-do list](docs/todo.jpg)

- Type in **Add a task…** and press **Enter** (or click **+**).
- Click the circle to complete a task. It disappears after a moment, and clicking again in time undoes it.
- **Esc** or clicking outside stops typing.

### Requirements

- GNOME Shell **51** (Wayland)
- To install from source: `gnome-extensions`, `glib-compile-schemas` and `msgfmt`
  - Fedora: `sudo dnf install gettext glib2-devel`
  - Debian/Ubuntu: `sudo apt install gettext libglib2.0-bin`

### Install

```bash
git clone https://github.com/IvanaFD/desk-widgets.git
cd desk-widgets
./install.sh
```

Then **log out and back in** and enable it:

```bash
gnome-extensions enable desk-widgets@ivanafd.github.io
```

You can also enable it from the **Extensions** app. To update, `git pull` and run `./install.sh` again. To uninstall, run `./install.sh --uninstall`.

### Privacy

Everything stays on your computer:

| What | Where |
|---|---|
| Calendar addresses and colours | `~/.config/desk-widgets/calendars.json` (readable only by you) |
| To-dos | `~/.config/desk-widgets/todos.json` |
| Photo thumbnails, cover art | `~/.cache/desk-widgets/` |
| Preferences | GSettings: `org.gnome.shell.extensions.desk-widgets` |

The only network requests go to the calendar addresses you add and to Spotify's servers for cover art. There is no tracking or telemetry.

### Troubleshooting

- **Widgets don't appear after installing**: log out and back in, because GNOME only loads new extensions at login. Then check `gnome-extensions info desk-widgets@ivanafd.github.io`.
- **Calendar says "Not found"**: you probably pasted the *public* address of a private calendar. Use the **secret** iCal address.
- **New events take a while to appear**: Google refreshes its iCal feed every few minutes. Click **⟳** to fetch again.
- **Spotify widget shows nothing**: open Spotify. The widget connects as soon as Spotify starts.
- **Logs**: `journalctl --user -f -o cat /usr/bin/gnome-shell | grep desk-widgets`

### Translations

Strings live in `po/`. To add a language:

```bash
cp po/desk-widgets.pot po/<lang>.po    # e.g. po/fr.po
# translate it, then:
./install.sh
```

To update the template after changing strings:

```bash
xgettext --from-code=UTF-8 -L JavaScript -k_ -kN_ --package-name=desk-widgets \
  -o po/desk-widgets.pot extension/extension.js extension/prefs.js
msgmerge -U po/es.po po/desk-widgets.pot
```

Contributions are welcome. Please open an issue first for larger changes.

---

## Español

![Desk Widgets en español](docs/spanish.jpg)

### Qué incluye

- **Reloj**: analógico o digital. La aguja de segundos y el día de la semana del reloj digital usan el color de tu tema.
- **Calendario**: estilo Google Calendar, con cuatro vistas: **día**, **semana**, **mes** y **agenda** (las próximas dos semanas en lista). El día y la semana tienen bloques de colores y la línea roja de "ahora", que se mantiene a la vista a lo largo del día. Puedes desplazarte para ver lo que pasó o lo que viene, y un minuto después de que paras vuelve a la hora actual.
- **Varios calendarios**: agrega cualquier dirección iCal (`.ics`) de Google, Outlook, Nextcloud, iCloud… y dale a cada uno su color.
- **Spotify**: canción, artista, portada y controles. Toca la portada para abrir Spotify.
- **Álbum de fotos**: presentación de una carpeta con transición suave. Toca para pasar a la siguiente.
- **Pendientes**: las tareas se quedan hasta que las marcas como hechas, y tienes un momento para deshacerlo.
- **Temas de color**: seis temas, el color de acento del sistema o el color que quieras.
- **Tu idioma**: español e inglés. Los meses y días salen en el idioma de tu sistema y la hora en formato de 12 h o 24 h según tu configuración de GNOME.

### Temas

Rosa, Azul, Verde, Morado, Naranja y Grafito, más **Color de acento del sistema** y **Color personalizado**. Se eligen en **Extensiones → Desk Widgets → ⚙ Configuración**, donde también puedes elegir el **estilo del reloj** (analógico o digital), la **vista del calendario**, el tamaño, qué widgets mostrar, la carpeta de fotos (por defecto `Imágenes/Álbum`) y cada cuánto cambian.

### Vistas del calendario

Toca el botón de vista (**Semana**) en el calendario para pasar por **Día → Semana → Mes → Agenda**, o elígela en la configuración. El calendario recuerda tu elección. En la vista de mes, toca un día para abrirlo; las flechas avanzan un día, una semana, un mes o dos semanas según la vista.

### Agregar un calendario de Google

1. Abre [Google Calendar](https://calendar.google.com) en la web → ⚙ **Configuración** → haz clic en tu calendario a la izquierda.
2. En **Integrar el calendario**, copia la **Dirección secreta en formato iCal**. La dirección *pública* solo sirve si el calendario es público.
3. Toca **⚙** en el widget de calendario, pega la dirección y presiona **Enter** (o toca **+**).

Los eventos que agregues en Google Calendar aparecen en el widget, que se actualiza cada 5 minutos. Google puede tardar un poco en publicar los cambios; toca **⟳** para actualizar al momento. Toca el **círculo de color** de un calendario para cambiar su color, o la **papelera** dos veces para quitarlo.

> **No compartas la dirección secreta.** Da acceso de lectura a tu calendario. Desk Widgets la guarda solo en tu computadora, en un archivo que solo tú puedes leer.

### Instalación

Requiere GNOME Shell **51** (Wayland). En Fedora, instala antes las herramientas con `sudo dnf install gettext glib2-devel`.

```bash
git clone https://github.com/IvanaFD/desk-widgets.git
cd desk-widgets
./install.sh
```

Después **cierra sesión y vuelve a entrar**, y actívala:

```bash
gnome-extensions enable desk-widgets@ivanafd.github.io
```

También puedes activarla desde la app **Extensiones**. Para actualizar, ejecuta `git pull` y luego `./install.sh`. Para desinstalar, `./install.sh --uninstall`.

### Privacidad

Todo se queda en tu computadora. Las direcciones de calendario y los pendientes se guardan en `~/.config/desk-widgets/`, y el archivo de calendarios solo lo puedes leer tú. Las únicas conexiones a internet son a las direcciones de calendario que agregues y a Spotify para las portadas. No hay rastreo ni telemetría.

### Problemas comunes

- **No aparecen los widgets**: cierra sesión y vuelve a entrar, porque GNOME solo carga extensiones nuevas al iniciar sesión.
- **El calendario dice "No encontrado"**: seguramente pegaste la dirección *pública* de un calendario privado. Usa la dirección **secreta**.
- **Los eventos nuevos tardan en aparecer**: Google actualiza el iCal cada pocos minutos. Toca **⟳** para volver a cargar.
- **El widget de Spotify está vacío**: abre Spotify. El widget se conecta en cuanto Spotify arranca.

---

## License

[GPL-3.0-or-later](LICENSE) © IvanaFD
