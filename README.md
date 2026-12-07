# StudiPlaner

Deutschsprachige Progressive Web App (PWA) für Studium und Ausbildung: nächste Frist sehen, freie Stunde finden, Lernblock einplanen, abhaken. Läuft komplett im Browser – kein Konto, keine Cloud, nach dem ersten Laden auch offline.

## Aufbau

| Ordner | Inhalt | Veröffentlichen? |
|---|---|---|
| `app/` | Die fertige App (HTML, CSS, JavaScript-Module, Manifest, Service Worker, Icons). Enthält **keine** persönlichen Daten. | **Ja – nur dieser Ordner** |
| `tests/` | Logiktests ohne persönliche Daten (`npm test`). | ja (optional) |
| `tools/` | Lokaler Server, Icon-Generator, Prüfung des öffentlichen Pakets. | ja (optional) |
| `privat/` | Startdatei-Generator, deine private Startdatei, Abnahmetests mit echten Daten. | **nein** |
| `Planung/`, Fachordner | Deine Anlagen. | **nein** |

`.gitignore` schließt alle privaten Ordner und Dateien aus. `npm run pruefen` kontrolliert, dass in `app/` keine persönlichen Begriffe oder Datendateien stehen.

## Lokal starten

Voraussetzung: Node.js ≥ 18 (keine weiteren Pakete nötig).

```
npm start            # http://localhost:8080
npm test             # allgemeine Logiktests
npm run abnahme      # Abnahmetests mit deinen privaten Startdaten
npm run startdaten   # Startdatei neu aus Excel + Korrekturen erzeugen
npm run pruefen      # öffentliches Paket auf persönliche Daten prüfen
```

`node tools/serve.js 8080 --lan` macht die App auch im WLAN erreichbar. Ohne HTTPS funktioniert auf dem Handy aber kein Offline-Modus und keine richtige Installation – dafür die HTTPS-Bereitstellung nutzen.

## Private Daten aufs Handy

1. `privat/studiplaner-startdaten.json` aufs Handy bringen – **nicht** über die öffentliche Webseite, sondern z. B. per AirDrop, iCloud Drive/Google Drive (privater Ordner), USB-Kabel oder E-Mail an dich selbst. In „Dateien“ bzw. „Downloads“ speichern.
2. Die App **so öffnen, wie du sie künftig nutzt** (bei iPhone: erst zum Home-Bildschirm hinzufügen und von dort öffnen).
3. *Mehr → Startdatei / Import (JSON) wählen* → Datei auswählen → Vorschau prüfen (gelb markiert: unklare Einträge) → *übernehmen*.
4. Klappt die Dateiauswahl nicht: Inhalt der Datei kopieren und *Mehr → Import-Text einfügen* nutzen.

Erneuter Import derselben oder einer neu erzeugten Startdatei legt keine Duplikate an. Abgehakte Blöcke, Status, Einplanungen, eigene Änderungen und gelöschte Einträge bleiben, wie sie sind.

**Wichtig:** Jeder Browser hat einen eigenen Datenstand. Safari, Chrome und die installierte Home-Bildschirm-App teilen ihre Daten nicht. Daten wandern nur per Backup-Datei.

## HTTPS-Bereitstellung (statisch)

Ausgeliefert wird ausschließlich der **Inhalt von `app/`**. Alle Pfade sind relativ, die App funktioniert also auch in einem Unterordner.

**GitHub Pages mit automatischem Deploy (empfohlen):**
1. Dieses Repository (ohne `privat/` und Anlagen – siehe `.gitignore`) nach GitHub pushen.
2. Einmalig *Settings → Pages → Build and deployment → Source: **GitHub Actions***.
3. Jeder Push auf `main` startet `.github/workflows/pages.yml`: Tests laufen, das Paket wird auf persönliche Daten geprüft, dann wird **nur `app/`** veröffentlicht.
4. Die Adresse steht unter *Settings → Pages* bzw. im Actions-Lauf, z. B. `https://<dein-name>.github.io/<repo>/`.

**Codespace:** Das Repository enthält `.devcontainer/devcontainer.json` (Node 20). Im Codespace `npm start` ausführen; Port 8080 wird automatisch weitergeleitet und in der Vorschau geöffnet.

**Ohne Git (nur Dateien hochladen):** *Add file → Upload files* → den **Inhalt** von `app/` hochladen, dann *Settings → Pages → Deploy from a branch → main / (root)*.

Alternativen: Netlify (Ordner `app` auf app.netlify.com/drop ziehen, mit Konto dauerhaft) oder Cloudflare Pages.

## Installation

- **iPhone (Safari):** Adresse öffnen → Teilen-Symbol → *Zum Home-Bildschirm* → *Hinzufügen*. Danach nur noch über das Symbol öffnen.
- **Android (Chrome):** Adresse öffnen → Menü ⋮ → *App installieren* bzw. *Zum Startbildschirm hinzufügen*.

## Sichern

- *Mehr → Vollständiges Backup speichern* erzeugt `studiplaner-backup_<Datum>.json` (auf dem Handy über „Teilen“ → *In Dateien sichern* / Drive). Optional mit Passwort (AES-256, das Passwort wird nirgends gespeichert – ohne Passwort keine Wiederherstellung). Die App erinnert, wenn das letzte Backup älter als 7 Tage ist.
- *Mehr → Backup wiederherstellen* ersetzt den Datenstand (direkt danach per „Rückgängig“ umkehrbar).
- *Mehr → Kalender exportieren (.ics)*: einmaliger Export von Terminen, Fristen, Anwesenheit und eingeplanten Blöcken (unverplante Blöcke werden ausgelassen).

## Updates

Daten liegen im `localStorage` des Browsers, App-Dateien im Cache des Service Workers. Für ein Update `VERSION` in `app/sw.js` und `APP_VERSION` in `app/js/app.js` erhöhen und neu hochladen (bzw. auf `main` pushen – GitHub Actions testet und veröffentlicht automatisch). Neue Dateien in `app/js/` zusätzlich in die Liste `FILES` in `app/sw.js` eintragen. Die App zeigt dann „Neue Version bereit“ (oder *Mehr → Nach Update suchen*). Deine Daten bleiben dabei unberührt.

## Funktionen (Kurzüberblick)

- **Heute:** nächste Frist, begründete Empfehlung für einen 60-Minuten-Block mit der nächsten freien Lücke (Termine, Anwesenheit, Puffer und Lernzeit berücksichtigt), heutige Einträge, Überfälliges, kompakter Monatskalender.
- **Kalender:** Monat/Woche, Heute-Sprung, Tag antippen, Einträge öffnen/bearbeiten/hinzufügen. Farbe *und* Text unterscheiden Studium/Ausbildung und Termin/Frist/Block/Anwesenheit; vorläufige Einträge sind gestrichelt. Einträge ohne Uhrzeit stehen in einer eigenen Gruppe. Serien haben ein Enddatum und einzeln änderbare Ausnahmen.
- **Aufgaben:** Reiter Studium/Ausbildung/Beide, Sortierung nach Dringlichkeit (Frist, nötige Vorarbeit, Priorität), Filter nach Modul, Kategorie und Status; To-do-Liste unverplanter Blöcke; getrennte Listen für eingereichte Abgaben und abgearbeitete Lernblöcke.
- **Einplanen:** Hinweis bei Überschneidungen und Blöcken nach der Frist. Das Verschieben eines Blocks ändert die Abgabefrist nie. Abhaken, Status und Löschen lassen sich rückgängig machen.
- **Anwesenheitsregeln** (z. B. Betrieb in Uni-Lücken): Fenster werden aus dem Stundenplan berechnet, Weg und Pause sind einstellbar.
- **Status im Kalender:** Fristen zeigen „in Arbeit“, „wartet“, „eingereicht“. Termine: Status direkt in der Detailansicht ändern – für einen einzelnen Tag oder die ganze Serie.
- **Erinnerungen** (*Mehr → Einstellungen*): x Tage vor Fristen zu einer festen Uhrzeit, zusätzlich Stunden vor Fristen mit Uhrzeit, Minuten vor eingeplanten Blöcken, Tagesüberblick; pro Aufgabe abweichend einstellbar. Anzeige auf „Heute“ und als Systembenachrichtigung (iPhone: nur in der Home-Bildschirm-App ab iOS 16.4). Ohne Server kommen Benachrichtigungen, wenn die App offen ist oder geöffnet wird (Android/Chrome teils auch im Hintergrund). Zuverlässig bei geschlossener App: *Fristen mit Alarmen exportieren (.ics)* und in den Handy-Kalender übernehmen.
- **Funktionen an/aus** (*Mehr → Einstellungen → Funktionen*): Erinnerungen, Blockempfehlung, Prüfungs-Countdown, Wochenfortschritt, Lern-Timer, Suche, Anwesenheit, Überfällig-Liste, Monatskalender, Backup-Erinnerung, Vibration.
- **Weitere Helfer:** Suche (Lupe oben), Lern-Timer für einen Block mit Abhaken am Ende, Prüfungs-Countdown, Wochenfortschritt mit Serie aktiver Tage, Lerntage für Vorschläge (z. B. Wochenende frei), „Kopie für nächste Woche“ (Übung 8 → Übung 9, Frist +7 Tage).
- Midnight-Dunkelmodus und Hell, 24-Stunden-Format, Woche ab Montag, Zeitzone Europe/Berlin.

## Sicherheit

- Alle Daten bleiben im Browser des Geräts; die App lädt nichts von fremden Servern (Content-Security-Policy erlaubt nur eigene Dateien).
- Import-, Backup- und gespeicherte Daten werden beim Einlesen streng geprüft (nur bekannte Felder, feste Formate für Datum/Uhrzeit/Status, Längen- und Größenlimits) und Texte beim Anzeigen maskiert – präparierte Dateien können keinen Code ausführen.
- Die App verweigert das Einbetten in fremde Seiten (Clickjacking-Schutz).
- Der lokale Server liefert nur `app/` aus und verweigert `--lan` zusammen mit `--privat`.
