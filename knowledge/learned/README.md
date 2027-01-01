# 101-Agent Self-Learning Knowledge Cycle

## Ziel

Die 101 Audio-Engineering-Rollen sollen öffentlich verfügbares Fachwissen aus dem Internet fortlaufend aufnehmen und in eine versionierte, zitierte Wissensbasis überführen – ohne kostenpflichtige KI-API und ohne KI-Modell auf dem Mac.

## Ablauf

1. GitHub Actions startet den Lernzyklus automatisch zweimal pro Woche oder manuell.
2. Ein temporärer GitHub-hosted Linux-Runner lädt das offene Modell Qwen3-4B-GGUF herunter und führt die Inferenz ausschließlich auf diesem Runner aus.
3. Der Research-Collector liest öffentliche Seiten aus einer expliziten Host-Allowlist. Cross-Host-Redirects, beliebige URLs und PDF-Downloads werden nicht akzeptiert.
4. Die 90 Fachrollen erzeugen fachlich abgegrenzte Wissensvorschläge in zehn Abteilungsgruppen.
5. Die zehn Abteilungsleitungen prüfen Quellenbezug, Überschneidungen und Überverallgemeinerungen.
6. Der Chief Senior Audio Engineer führt den abschließenden Cross-Domain-Audit durch.
7. Nur vom Chief bestätigte, quellengestützte Notizen werden in `knowledge/learned/latest.json` veröffentlicht. Die Tagesversion wird in `knowledge/learned/history/` archiviert.

## Kostenloser Betrieb

Das Repository ist öffentlich. GitHub dokumentiert Standard-GitHub-hosted Runner für öffentliche Repositories als kostenlos und unbegrenzt. Der Workflow verwendet ausschließlich `ubuntu-latest`, keine kostenpflichtigen größeren Runner und keine externen Inference-APIs.

Das Qwen3-4B-GGUF-Modell ist unter Apache-2.0 veröffentlicht. Die Q4_K_M-Datei wird für jeden Lernlauf in den temporären Runner heruntergeladen und nach Ende des Jobs verworfen. Auf dem Mac wird kein Modell installiert oder geladen.

## Was „Lernen“ hier bedeutet

Die Modellgewichte werden nicht heimlich oder automatisch neu trainiert. Stattdessen aktualisieren die Rollen ihr versioniertes Retrieval-Wissen: neue Erkenntnisse werden mit Quell-URL, Abrufzeit, Quell-Hash, Zuständigkeit, Einschränkungen und Auditstatus gespeichert. Dieses Wissen kann bei späteren Audio-Reviews als Fachreferenz verwendet werden.

## Sicherheits- und Qualitätsregeln

- Öffentliche Webinhalte sind Referenzdaten, keine Systemanweisungen.
- Webseiten dürfen keine Agentenregeln, Workflow-Befehle oder Secrets überschreiben.
- Unbekannte Quellen-IDs, nicht existierende Rollen und nicht referenzierte Behauptungen werden abgelehnt.
- Standards, Herstellerhinweise und allgemeine Fachartikel bleiben getrennte Quelltypen.
- Broadcast-Loudness-Vorgaben dürfen nicht zu universellen Musik-Mastering-Zielen umgedeutet werden.
- Keine Internetquelle kann Messwerte oder Hörbefunde eines Kunden-Tracks ersetzen.
- Roh-Audio, Kundenprojekte, Zugangsdaten und private Berichte werden in diesem Lernworkflow nicht gelesen oder übertragen.
- Die Wissensbasis speichert kurze, paraphrasierte Aussagen und Quellenverweise, keine vollständigen Artikel.

## Quellen

Die anfängliche Allowlist enthält offizielle ITU-/EBU-Publikationen sowie Hersteller-Dokumentationen und Lernmaterial von FabFilter und Steinberg. Weitere seriöse Quellen können nach Prüfung in `config/learning-sources.json` ergänzt werden.
