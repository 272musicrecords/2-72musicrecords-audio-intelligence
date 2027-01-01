# Analyzer-Browservorschau

Im Repository-Stamm genau diesen Startbefehl ausführen:

```sh
node companion/preview-server.mjs
```

Danach `http://127.0.0.1:4173/` im Browser öffnen. Die Vorschau verwendet die vorhandenen Renderer-Dateien, bindet nur an Loopback und zeigt keine Analysewerte. Der WAV-Auswahlknopf meldet deshalb korrekt, dass der Import nur in der nativen macOS-App verfügbar ist. Anmeldung, Planfreigabe und Socket-Kommunikation sind nicht verbunden.

Für die native Entwicklungs-App zuerst im Ordner `companion` `npm run build:audio` ausführen und danach `npm start`. Der WAV-Dialog bleibt im Electron-Hauptprozess; an den Renderer wird nur der geprüfte Messbericht, niemals ein Dateipfad, zurückgegeben. Audio wird lokal verarbeitet und nicht hochgeladen.
