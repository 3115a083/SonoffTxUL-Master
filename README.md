# TX Ultimate Master

Visueller Editor für Sonoff TX Ultimate mit [TX Ultimate Easy](https://github.com/edwardtfn/TX-Ultimate-Easy). Die Home-Assistant-Integration läuft lokal und nutzt bestehende ESPHome-Geräte. Version **0.3.0** mit nativem Home-Assistant-Aktionseditor.

[Im Home Assistant Marktplatz öffnen](https://my.home-assistant.io/redirect/marketplace_repository/?owner=3115a083&repository=SonoffTxUL-Master&category=integration) · [Integration einrichten](https://my.home-assistant.io/redirect/config_flow_start/?domain=txul_master)

## Installation

1. ESPHome mit dem Schalter verbinden. Die Integration benötigt einen Schalter, der das Projektmodell `tx_ultimate_easy` oder die entsprechende Firmware-Entität meldet. Sie flasht keine Firmware.
2. Unter **Einstellungen > Marktplatz > Über Link hinzufügen** GitHub verbinden und das benutzerdefinierte Repository `https://github.com/3115a083/SonoffTxUL-Master` als **Integration** hinzufügen. Auf älteren Systemen HACS nutzen. Die stabile Version herunterladen und Home Assistant neu starten.
3. Unter **Einstellungen > Geräte & Dienste > Integration hinzufügen** nach **TX Ultimate Master** suchen. Als Administrator **TxMaster** in der Seitenleiste öffnen.
4. Den erkannten Schalter auswählen, eine Taste antippen und die Geste auswählen. Ein zweiter Tipp auf dieselbe Taste zeigt wieder die Flächengesten. Erst **+ Kurzbefehl** oder **Aktion hinzufügen** legt eine Belegung an. Oben rechts über das Diskettensymbol speichern. Die Vorschau schaltet keine Geräte. Beim Speichern werden die Statuslichter sofort abgeglichen.
5. Die Geste am Schalter ausführen und das Ziel prüfen. Das Pfeilsymbol lädt Geräte und gespeicherte Profile neu.

## Editor

- **Kurzbefehl** bietet einfache Schalt- und Dimmaktionen. Die Entitätsauswahl filtert nach passenden Gerätetypen. Vorhandene Belegungen aus 0.1.0-beta bleiben erhalten.
- **Home Assistant** öffnet die native Aktionsfolge der Geste mit Wenn-dann, Szenen, Geräteaktionen und Bereichszielen, soweit die jeweilige Aktion diese unterstützt. Gruppen sind als passende Gruppenentität wählbar. Pro Geste läuft höchstens eine Instanz der Folge. Kurzbefehle starten unabhängig davon. Für eine feste Reihenfolge alle Schritte in die Folge legen. Beim Speichern wird eine laufende Folge des bearbeiteten Geräts gestoppt.
- **Vorschau** markiert die gewählte Taste blau. Der kleine Balken wird grün, wenn ein direktes Kurzbefehlziel eingeschaltet, geöffnet oder in Wiedergabe ist. Ziele aus bedingten Aktionsfolgen werden nicht vorausberechnet. Im Tab **Statuslicht** zeigt **Vorschau** die ausgewählte Regel unabhängig vom Sensorwert. **Live anzeigen** berücksichtigt Prioritäten und Ruhebedingungen.
- Die Oberfläche verwendet die mit Home Assistant ausgelieferten Editoren. Nach dem Update Home Assistant neu starten und bereits geöffnete Browserseiten einmal vollständig neu laden.

## Wischen und Raumlicht

Unter **Bedienung** direkt eine Wischrichtung wählen. Die Flächengesten bleiben bei ausgewählter Taste sichtbar. EU-Schalter melden links und rechts, US-Schalter hoch und runter. Falls die Registry keine Achse erkennen lässt, zeigt der Editor alle Richtungen zur Konfiguration. Die Hardware bestimmt, welche davon auslösen.

1. **Wischen links** wählen und **Alle Lampen im Bereich aus** öffnen.
2. Bereich im nativen Picker wählen. **Zur Aktionsfolge hinzufügen** drücken und speichern. Die Vorlage ergänzt eine Aktion am Ende der Folge. Sie erfasst alle Lichtentitäten des gewählten Bereichs, gegebenenfalls auch Statuslichter.
3. **Wischen rechts** beispielsweise mit einer Szene oder **Kurzbefehl > Heller** belegen.

TxMaster verarbeitet sowohl das ESPHome-Ereignis als auch aktivierte Swipe-Binärsensoren. Meldungen aus beiden Quellen für dieselbe Richtung innerhalb von 600 ms zählen einmal. Die letzte empfangene Geste erscheint nach dem Neuladen. Lokale Relaisbelegungen vor dem Test prüfen.

## Statuslicht und Nachtmodus

Für die Spiegelung eine Lampe als Quelle auswählen, Bedingung **Ist gleich** mit Wert `on` beibehalten, unter **Darstellung** Farbe und/oder Helligkeit übernehmen und LED-Ziele wählen. Fehlen RGB-Werte oder Helligkeit, greifen die eingestellten Ersatzwerte. Die Anzeige folgt auch Änderungen bei eingeschalteter Lampe.

Unter **Ruhe** öffnet ein Tipp auf die Geräteoptionen die native Steuerung des Schalters. Änderungen dort wirken direkt. Der Nachtmodus hat Vorrang vor den verwalteten LEDs und pausiert TxMaster-Klingelsignale. Seine eigene Farbe und Helligkeit bestimmt die Firmware. Die Unterdrückung von Tastentönen, Vibration und Relais-LEDs ist getrennt einstellbar. Der Gerätezustand bleibt über Neustarts erhalten.

Optional **Dem Schlafsignal folgen** wählen und einen separaten Zeitplan oder Helfer als Schlafmodus hinterlegen. TxMaster setzt den Geräteschalter beim Einrichten, nach Wiederverbindung und bei Signalwechsel. Bei unbekanntem Schlafsignal bleibt der Gerätemodus unverändert. Abwesenheit aktiviert den Gerätemodus nicht. Beim Entkoppeln oder Zurücksetzen bleibt der aktuelle Nachtmodus am Gerät erhalten.

## Änderungen sichern

Beim Verlassen mit ungespeicherten Änderungen erscheint eine Rückfrage. Beim Schließen eines Browserfensters entscheidet der Browser über die Anzeige. Nach bestätigtem Zurücksetzen stellt **Zurücksetzen rückgängig machen** die zuletzt gespeicherte Belegung auch nach Neustart wieder her, solange keine neue Belegung für dieses Gerät gespeichert wurde. Ungespeicherte Eingaben sind davon ausgeschlossen.

## Beispiele

| Aufgabe | Einstellung |
| --- | --- |
| Leselicht | Taste 1, Tippen, Umschalten, gewünschte Lampe |
| Dimmen | EU links dunkler, rechts heller, je 15 %. US hoch und runter |
| Alles aus | Mehrfinger-Tippen, Ausschalten, mehrere Lampen oder eine Lichtgruppe |
| Musik | Doppeltippen für Play/Pause, Halten für den nächsten Titel |
| Lüften | Statuslicht, CO2-Sensor, Über, 1000, Rot, linke Seite |
| Lichtstatus | Lampenentität, Ist gleich, `on`, oben und unten als Ziele |
| Türklingel | Dieselbe Ereignis- oder Binärsensor-Entität in jedem gewünschten Raum auswählen |
| Nachtruhe | Zeitplan oder Schlafhelfer und optional Person oder Präsenzsensor auswählen |

Für Szenen, komplexe Abläufe und andere Geräte ein vorhandenes HA-Skript auswählen. Nur vertrauenswürdige Skripte und Ziele verwenden. Jeder mit physischem Zugriff auf den Schalter kann sie auslösen.

## Firmware und Grenzen

- Der Editor verarbeitet `esphome.tx_ultimate_easy` mit der Geräte-ID von HA. In den Entwicklerwerkzeugen lässt sich das Ereignis beobachten. Die Firmware unterscheidet je nach Ausrichtung zwei Wischrichtungen. Bei Instant Click können Mehrfachklicks entfallen und beim Wischen lokale Relais auslösen. Für ausschließlich über HA gesteuerte Tasten die lokale **Button action** bewusst auf **None** stellen. Dann entfällt die lokale Relaisbedienung dieser Taste auch bei HA-Ausfall.
- Seiten und einzelne Pixel sind in ESPHome teils standardmäßig deaktiviert. Die gewünschten Entitäten unter Geräte & Dienste aktivieren. Für einzelne LED-Paare das Firmwaremodul `hw_leds_individual` einbinden und die passenden LED-Nummern als zwei Ziele wählen. Die Vorschau zeigt Seiten und eine Liste aktiver Ausgänge, keine exakte Pixelposition.
- Bei konkurrierenden Regeln gewinnt pro Entität die oberste passende Regel. Ansonsten wird der Ausgang ausgeschaltet. Pro physischem LED-Bereich nur eine Art von Ausgang verwenden. Gesamtring, Seiten und Einzelpixel können sich überlappen. Lokale LED-Effekte und externe Automationen können die Anzeige überschreiben.
- Für Klingelsignale wird die ESPHome-Aktion `esphome.<knoten>_rtttl_play` aus dem Speaker-Modul benötigt. Lautstärke am Gerät über **Speaker Volume** einstellen. Das alternative Media-Player-Modul bietet diese Aktion nicht. Binärsensoren lösen bei off zu on aus, Event-Entitäten bei neuem Zeitstempel. Zwei Sekunden Sperrzeit je Gerät.
- Ruhe betrifft nur die hier verwalteten Statuslichter und Klingeltöne. Schlaf ist bei `off` inaktiv, Anwesenheit bei `home` oder `on` aktiv. Bei fehlendem Signal bleibt es ruhig. Gesten funktionieren weiter.
- Profile sind an Geräte-IDs und Entitätsnamen gebunden. Nach Umbenennungen Ziele prüfen. **Zurücksetzen** entfernt das ausgewählte Profil. Vor dem Deinstallieren Profile zurücksetzen, um die LED-Ausgänge auszuschalten.

## Tests

`python3 -m unittest discover -s tests` prüft die Regelverarbeitung. Der GitHub-Workflow testet zusätzlich den Editor in Chrome und den Lebenszyklus im offiziellen Home-Assistant-Container. Ein physischer Schalter ist für die abschließende Abnahme erforderlich.
