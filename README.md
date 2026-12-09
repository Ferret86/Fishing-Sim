# 🎣 Fishing Sim – Der Steg


Browser-Angelsimulation mit Echtzeit-3D (Three.js), Tag/Nacht-Zyklus und Mehrspieler (WebSocket).


## Starten
```bash
npm install
npm start          # http://localhost:3000   (PORT=… zum Ändern)
```
Mehrere Browser-Tabs/Rechner auf dieselbe Adresse = Multiplayer.

## Spielprinzip
Fische fangen → am Fischmarkt verkaufen → bessere Ausrüstung kaufen → tiefer/weiter hinaus → seltenere Fische.

| Taste | Aktion |
|---|---|
| WASD / Shift | laufen / rennen |
| Maus | umsehen (Klick ins Bild fängt die Maus ein; Alternative: rechte Maustaste ziehen) |
| Linksklick / Leertaste halten | Wurfkraft aufladen, loslassen = auswerfen |
| Klick bei **!** | anschlagen, danach gedrückt halten, um den grünen Bereich auf dem Fisch zu halten |
| E | Fischmarkt (verkaufen & aufrüsten) |
| L | Fischlexikon · Tab Rangliste · Enter Chat · G Grafikstufe · M Ton |

## Technik
- `public/js/world.js` – Himmel (Sky-Shader), eigener Ozean-Shader (Wellen, Fresnel, Himmels-Cubemap, Schaum), Bloom, Tag/Nacht
- `public/js/main.js` – Spielschleife, Angel-Zustandsmaschine, Drill-Minispiel, UI, Netzwerk-Client
- `public/js/data.js` – Fische, Ausrüstung, Welt-/Wellenphysik (wird auch vom Server importiert)
- `server.js` – statische Dateien + WebSocket (Spieler, Chat, Rangliste, schwankende Marktpreise, synchrone Tageszeit)
