# Mischpult – Anleitung

Mischpult ist eine Web-App für den Browser am Mac und am Handy. Sie hat keinen eigenen Server: Deine Daten gehen nur zwischen deinem Gerät und Spotify hin und her.

## 1. Spotify-App anlegen (einmalig, ca. 3 Minuten)

1. Öffne https://developer.spotify.com/dashboard und melde dich mit deinem Spotify-Konto an.
2. Klicke **Create app**:
   - App name: `Mischpult` (beliebig)
   - App description: beliebig
   - **Redirect URIs**: die Adresse, unter der Mischpult läuft. Am besten beide eintragen:
     - `http://127.0.0.1:8888/` (zum Testen am Mac)
     - deine Online-Adresse aus Schritt 3, z. B. `https://deinname.github.io/mischpult/`
   - Bei „Which API/SDKs are you planning to use?“: **Web API** anhaken.
3. Speichern und die **Client ID** kopieren. Das Client Secret brauchst du nicht.

> Spotify erlaubt eigene Apps nur mit **Spotify Premium**. Du kannst bis zu 5 weitere Personen unter „User Management“ eintragen.

## 2. Am Mac starten

Im Ordner `mischpult` im Terminal:

```bash
python3 -m http.server 8888 --bind 127.0.0.1
```

Dann http://127.0.0.1:8888/ öffnen, die Client ID eintragen und auf „Mit Spotify verbinden“ klicken.

## 3. Aufs Handy bringen (kostenlos)

Damit Mischpult auch unterwegs läuft, braucht es eine HTTPS-Adresse. Zwei einfache Wege:

**GitHub Pages**
1. Neues öffentliches Repository `mischpult` auf github.com anlegen.
2. Den Inhalt dieses Ordners hochladen (Add file → Upload files).
3. Settings → Pages → Branch `main`, Ordner `/ (root)` → Save.
4. Nach etwa einer Minute läuft die App unter `https://DEINNAME.github.io/mischpult/`.

**Netlify Drop**
1. https://app.netlify.com/drop öffnen und den Ordner `mischpult` hineinziehen.
2. Die angezeigte Adresse (z. B. `https://xyz.netlify.app/`) verwenden.

Danach diese Adresse in der Spotify-App als Redirect URI ergänzen (Schritt 1.2). Der Schrägstrich am Ende muss genau übereinstimmen.

Am iPhone: Adresse in Safari öffnen → Teilen → **Zum Home-Bildschirm**. Dann startet Mischpult wie eine App.

## Was die App kann

| Bereich | Funktionen |
|---|---|
| 🔀 Mixer | Mehrere Playlists zu einer Mix-Playlist mischen; Gewichtung in Prozent; denselben Künstler nicht direkt hintereinander; doppelte Songs und Versionen nur einmal; kürzlich gehörte Songs auslassen; Länge in Songs oder Minuten; Filter nach Erscheinungsjahr; beliebig viele gespeicherte Mixe (z. B. „Gym“, „Autofahrt“), auf allen Geräten gleich; Schnellmix ohne Speichern |
| ✨ Entdecken | Zeitmix (genau X Minuten), Vergessene Schätze, Zeitreise nach Erscheinungsjahr und Jahrzehnt, Neuerscheinungen deiner Künstler |
| 📊 Stats | Hör-Persönlichkeit je Zeitraum und Entwicklung, Top-Künstler, Top-Songs (als Playlist speicherbar), „Deine Jahre“ nach Like-Datum, Playlist-Analyse mit Überschneidungen |
| 🎉 Spaß | Song-Quiz (Titel oder Künstler, mit 4 Antworten), Party-Modus mit Wunschliste und Warteschlange, Sleep-Timer mit Ausblenden |
| 🧹 Aufräumen | Duplikate finden und entfernen, nicht verfügbare Songs finden und entfernen |

## Wie die Mixe gespeichert werden

Jeder Mix ist eine private Playlist namens „🔀 Name“ in deinem Spotify-Konto. Die Einstellungen stehen in ihrer Beschreibung, zum Beispiel `mixify:c_g_d:…`. Deshalb sieht jedes Gerät, auf dem du Mischpult öffnest, dieselben Mixe. Ändere diese Beschreibung nicht von Hand.

„Neu mischen“ ersetzt den Inhalt dieser Playlist. Abgespielt wird sie mit ausgeschaltetem Spotify-Shuffle, damit deine Reihenfolge erhalten bleibt (Künstler verteilt, Gewichtung).

## Grenzen der Spotify-API

- Wiedergabe steuern (Abspielen, Quiz, Party, Sleep-Timer) geht nur mit Premium und einem offenen Spotify-Gerät.
- „Zuletzt gehört“ liefert Spotify nur für die letzten 50 Songs.
- Tempo/BPM, Stimmung und Popularität stellt Spotify für eigene Apps nicht mehr bereit.
- Den Sleep-Timer und den Party-Modus musst du geöffnet lassen. iPhones erlauben oft keine Lautstärkeregelung von außen. Dann stoppt der Sleep-Timer nur, ohne auszublenden.
- „Lieblingssongs“ kann Mischpult lesen, aber in den Aufräum-Tools nur Playlists bearbeiten.
