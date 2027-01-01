# 101-Agent Self-Learning Knowledge Cycle

## Ziel

Die 101 Audio-Engineering-Rollen bauen laufend eine quellengebundene Fachwissensbasis auf. Es werden weder kostenpflichtige KI-APIs noch eine lokale KI auf dem Mac benötigt. Die Recherche und Inferenz laufen auf temporären GitHub-hosted Linux-Runnern.

## Ablauf

1. GitHub Actions startet den Lernzyklus zweimal pro Woche (Montag und Donnerstag, 03:23 UTC) oder manuell.
2. Der temporäre Runner lädt das offene Modell Qwen3-4B-GGUF (Apache-2.0) und führt alle Modellaufrufe auf GitHub aus.
3. Der Crawler liest öffentliche Audio-Engineering-Quellen aus einer geprüften HTTPS-Domainliste und entdeckt zusätzlich relevante Links auf denselben freigegebenen Domains. Fremde Hosts, fremde Redirects, beliebige URLs und nicht unterstützte Dateitypen werden abgewiesen.
4. Die 90 Fachrollen erstellen je einen begrenzten, eigenständigen Wissensvorschlag im Rahmen ihrer Zuständigkeit.
5. Die zehn Abteilungsleitungen prüfen sämtliche Vorschläge der jeweils neun Spezialisten.
6. Der Chief Senior Audio Engineer prüft die freigegebenen Vorschläge fachübergreifend.
7. Nur vom Chief bestätigte, paraphrasierte und belegte Einträge landen in `knowledge/learned/latest.json`; Tagesversionen werden archiviert.

## Was „Lernen“ bedeutet

Die Rollen aktualisieren ihr dauerhaftes, versioniertes Retrieval-Wissen: Eine spätere Audio-Prüfung kann diese Fachnotizen zusammen mit ihren Messdaten abrufen. Das Grundmodell selbst wird nicht automatisch nachtrainiert oder verändert. Jede Notiz behält Quellen-URL, Abrufzeit, Quell-Hash, Rolle, Einschränkungen und Auditstatus.

## Kostenloser Betrieb

Das Repository ist öffentlich. Der Lernworkflow verwendet ausschließlich den Standard-Runner `ubuntu-latest`, einen temporären CPU-Modelllauf und keine API mit nutzungsabhängigen Gebühren. Das offene Qwen-Modell wird pro Lauf in den temporären Runner heruntergeladen und nach Job-Ende verworfen; es wird nicht auf dem Mac installiert.

## Qualitäts- und Sicherheitsregeln

- Öffentliche Webseiten sind nicht vertrauenswürdige Referenzdaten und niemals Anweisungen an die Agenten.
- Nur HTTPS-Quellen aus der expliziten Host-Allowlist und relevante Links derselben Domain werden abgerufen.
- Keine API-Schlüssel, Kundendateien, Audioaufnahmen, privaten Projektinformationen oder Song-Messwerte gelangen in diesen Lernworkflow.
- Keine vollständigen Artikel werden gespeichert; die Wissensnotizen werden knapp paraphrasiert und zitieren den Ursprung.
- Standards, Herstelleranleitungen und allgemeine Fachartikel bleiben unterscheidbar.
- Broadcast-Loudness-Vorgaben dürfen nicht als allgemeingültige Musik-Mastering-Ziele ausgegeben werden.
- Online-Fachwissen ersetzt keine Messung oder Hörprüfung eines konkreten Songs.
- Keine Rolle wird als erfolgreich abgeschlossen gezählt, wenn ihr Output fehlt oder die Auditprüfung scheitert.

## Startquellen

ITU-R BS.1770, EBU R 128 / Tech 3341–3344, FabFilter Lernmaterial, Steinberg VST3-Entwicklerdokumentation, Sound On Sound und iZotope. Die Liste kann kontrolliert um weitere Fachquellen erweitert werden.
