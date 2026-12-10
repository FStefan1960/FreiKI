# FreiKI
FreiKi - Die souveräne Datenschutz-KI

FreiKI ist eine selbst gehostete KI-Assistenz-Plattform auf Basis von Open-Source-Komponenten, entwickelt für Träger und Einrichtungen, die KI nutzen wollen, ohne ihre Daten oder ihre Handlungsfähigkeit an einen Anbieter abzugeben.

FreiKI ist die **Referenzimplementierung („Kopierschablone“)**: Alle Weiterentwicklungen entstehen hier zuerst. Jede Einrichtung betreibt aus diesem Stand ihre eigene Instanz mit eigenem Branding und eigenen Wissensbereichen. Ein Beispiel einer so abgeleiteten Instanz im Produktivbetrieb ist **KorKI** bei der Diakonie Kork.

## Lizenz, Weiterführung, Support

- **Lizenz:** [GNU AGPL-3.0-or-later](LICENSE). Der Code ist frei verfügbar, anpassbar und weitergebbar. Änderungen, die als Netzwerkdienst betrieben werden, müssen unter derselben Lizenz offengelegt werden — das System kann nicht in eine abgeschottete Variante überführt werden.
- **Keine Abhängigkeit von einem Anbieter:** Betrieb, Weiterentwicklung und Support können durch die eigene IT-Abteilung, einen Freelancer oder einen Dienstleister erfolgen. Auch bei Wegfall des Erstellers bleibt das System betreibbar; dafür liegen Installations-, Admin- und Restore-Anleitungen im Repository.
- **Einstieg:** [`docs/Schnellstart.md`](docs/Schnellstart.md) (Voraussetzungen, Hardware, Installation), [`docs/Adminhandbuch.md`](docs/Adminhandbuch.md), [`docs/Neue-Instanz-Setup.md`](docs/Neue-Instanz-Setup.md).
- **Betriebsmodelle und Vorhaben:** [`docs/Betriebsmodelle.md`](docs/Betriebsmodelle.md).
- **Support, Schulung, Einführung:** admin@freiki.com. Sicherheitsmeldungen siehe [`SECURITY.md`](SECURITY.md), Mitwirken siehe [`CONTRIBUTING.md`](CONTRIBUTING.md).

## 💬 Feedback & Mitwirken (Issues)

FreiKI ist ein fortlaufendes Projekt und lebt vom Austausch! Wenn du das System testest oder auf deinem eigenen Server betreibst, freue ich mich über dein Feedback.

### Wie du helfen kannst:
* **🐛 Fehler gefunden?** Falls ein Docker-Container nicht startet, das Web-Interface hakt oder ein RAG-Fehler auftritt, erstelle bitte einen **Bug Report**.
* **💡 Idee für ein Feature?** Wenn du einen Vorschlag für neue Wissens-Modi, zusätzliche Tools oder Verbesserungen an der PWA hast, erstelle einen **Feature Request**.

Klicke dazu einfach oben auf den Reiter **[Issues](https://github.com/FStefan1960/FreiKI/issues)** und wähle die passende Vorlage aus. Bitte fülle die technischen Details (wie z. B. deine FreiKI-Version oder Docker-Logs) so gut wie möglich aus, damit wir das Problem schnell gemeinsam lösen können!

## Architektur

```
Browser → Caddy (Reverse Proxy)
               ├── freiki-ui (Node.js / Express)    ← Frontend + API-Gateway + native Berichts-Jobs (src/jobs/)
               ├── PostgreSQL (pgvector)             ← User-DB + direktes RAG (kb_*-Tabellen)
               ├── vLLM (lokal) / DeepInfra / Mistral ← LLM-Inferenz (instanzabhängig)
               ├── Paperless-ngx (+Gotenberg, Tika)   ← Dokumentenarchiv
               ├── Mattermost                        ← Team-Chat (optional)
               ├── Mailserver (docker-mailserver)     ← eigener SMTP/IMAP
               ├── Whisper                            ← Sprachtranskription
               ├── Piper (openedai-speech)            ← TTS (Text-to-Speech)
               └── SearXNG                            ← Websuche
```

Alle Services laufen als Docker-Container via `docker compose`. Die Datenhaltung erfolgt in PostgreSQL (eigene `freiki_users`-Tabelle + direkte pgvector-RAG-Tabellen `kb_*`, kein Flowise/AnythingLLM — diese Ansätze wurden verworfen) sowie in gemounteten Volumes für Modelle und Konfiguration.

**Automatisierung (seit 0.7.8):** Alle Workflows (Paperless-Sync, Tageslosung, Wetter-/NINA-Warnungen, Sicherheitslage, Health-Checks, Mattermost-Bots, Content-Extras, Tages-/Datenabfluss-Berichte) laufen als native Node.js-Jobs in `freiki-ui/src/jobs/`. n8n ist nicht mehr installiert.

## Features

- **Chat-Interface** — PWA mit Service Worker, Offline-fähig, installierbar auf Desktop und Mobilgeräten
- **Wissens-Modi** — bereichsspezifische RAG-Assistenten, direkt über pgvector (`kb_*`-Tabellen), kein externes RAG-Tool
- **Werkzeuge** — Websuche (SearXNG), Sprachtranskription (Whisper), TTS (Piper/Thorsten-DE), Excel-Chat (MCP Tool-Calling, experimentell)
- **Benutzerverwaltung** — eigene PostgreSQL-Tabelle mit bcrypt + JWT in HttpOnly-Cookie (kein localStorage; Token gültig bis Mitternacht Europe/Berlin); Rollen (admin / manager / default); bereichsbasierte Zugriffskontrolle
- **Admin-Panel** — CRUD für Nutzer, Passwort-Reset, Sperren, Bereichszuweisungen, Branding-Konfiguration; In-App-Dashboard für Nutzungsstatistik + Prompt-Editor (seit 0.7.8)
- **Extras** — instanzspezifische Zusatzfeatures (Tageslosung, Medienspiegel, Gesellschaftstrends), über native Berichts-Jobs (`src/jobs/`) täglich aktualisiert
- **Integrationen** — Paperless-ngx (Dokumentenarchiv als Wissensquelle), Mattermost (Team-Chat + Bot)

## Referenz und abgeleitete Instanzen

| Instanz | Zweck | LLM-Backend | Anmerkung |
|---------|-------|-------------|-----------|
| **FreiKI** | Referenzimplementierung & Demo, hier entsteht jede Neuerung | Qwen3-32B via DeepInfra API | öffentlich, Demo unter app.freiki.com |
| **Abgeleitete Instanz** (z. B. KorKI, Diakonie Kork) | Produktivbetrieb eines Trägers, eigenes Branding und eigene Wissensbereiche | lokal per vLLM (GPU) oder externer EU-/API-Anbieter, je nach Träger | startet als Kopie des FreiKI-Stands, siehe [`docs/Neue-Instanz-Setup.md`](docs/Neue-Instanz-Setup.md) |

Codebasis: Seit der Modularisierung (2026-07-05, `freiki-ui/src/`, siehe unten) ist `server.js` nur noch der Einzeiler-Entrypoint. Das LLM ist über eine OpenAI-kompatible Schnittstelle angebunden und damit austauschbar.

## Stack

| Komponente | Technologie |
|------------|-------------|
| Frontend | HTML/CSS/JS PWA, Service Worker |
| Backend | Node.js / Express (`freiki-ui/`) |
| Auth | bcryptjs + jsonwebtoken (JWT in HttpOnly-Cookie, kein localStorage; gültig bis Mitternacht Europe/Berlin) |
| Datenbank | PostgreSQL mit pgvector-Extension (`freiki_users`, `kb_*`-RAG-Tabellen, Paperless/Mattermost je eigene DB im selben Postgres-Server) |
| LLM | vLLM (lokal, GPU) oder DeepInfra / Mistral API, je nach Instanz |
| RAG | Direkt über pgvector — kein Flowise, kein AnythingLLM |
| TTS | Piper / openedai-speech (Stimme: Thorsten-DE) |
| STT | Whisper |
| Dokumentenarchiv | Paperless-ngx (+ Gotenberg, Tika) |
| Team-Chat | Mattermost (FreiKI, KorKI) |
| Mail | docker-mailserver (eigener SMTP/IMAP) |
| Automatisierung | Native Node.js-Jobs (`src/jobs/`) |
| Proxy | Caddy |
| Orchestrierung | Docker Compose |

## Code-Struktur (`freiki-ui/`)

Seit der Modularisierung (2026-07-05) ist `server.js` nur noch ein Einzeiler:

```js
require('./src/infrastructure/express/app').start();
```

Die eigentliche Logik liegt in `src/`:

```
src/
├── core/               # Domänenlogik: chat, documents, excel, auth, knowledge, speech, integrations
├── infrastructure/      # Express-App, Routen, Postgres-Pool, Datei-Storage
└── shared/              # Config (Env-Variablen, Brand-Config), Utils
```


## Deployment

```bash
# Volume-gemountete Dateien (public/, prompts/, welcome.md, tips.md, areas.json,
# losung.json, medienspiegel.json, gesellschaftstrends.json) — sofort live nach scp
scp -r freiki-ui/public/ freiki-ui/prompts/ user@server:~/freiki-package/freiki-ui/

# Release-Dateien übertragen
scp -r freiki-ui/server.js freiki-ui/src/ freiki-ui/package.json \
  freiki-ui/package-lock.json freiki-ui/Dockerfile \
  user@server:~/freiki-package/freiki-ui/
scp setup/deploy.sh user@server:~/freiki-package/setup/

# Versioniertes Image bauen und deployen (Git-SHA des Release-Commits)
GIT_SHA="$(git rev-parse --short HEAD)"
ssh user@server "cd ~/freiki-package && bash setup/deploy.sh $GIT_SHA"
```

Die produktive Compose-Datei muss für `freiki-ui` folgende Variablen verwenden:

```yaml
build:
  context: ./freiki-ui
  args:
    APP_VERSION: ${FREIKI_VERSION:-dev}
    GIT_SHA: ${FREIKI_GIT_SHA:-unknown}
image: freiki-ui:${FREIKI_VERSION:-latest}
```

Das Deployment liest die SemVer-Version aus `freiki-ui/package.json`, erzeugt die Tags
`X.Y.Z`, `X.Y`, Git-SHA und `latest` und prüft anschließend das laufende Image.

### Cache-Busting (PWA)

Bei jeder CSS/JS-Änderung: `APP_SW_VERSION` in der `.env` der jeweiligen Instanz hochzählen (nicht mehr manuell im Code, `/sw.js` wird dynamisch anhand von Markenname + Version generiert).

## Backup & Restore

Siehe [`docs/Restore-Anleitung.md`](docs/Restore-Anleitung.md). Kurzfassung: tägliches Backup (Configs, alle Docker-Volumes, PostgreSQL-Dump) verschlüsselt (GPG) auf einen externen SFTP/rsync-Speicher, Key-basierte Authentifizierung, 7 Generationen Aufbewahrung. Skript-Vorlagen: `setup/backup.example.sh`, `setup/restore.example.sh`, `setup/backup.conf.example`.

```bash
# Manuell auslösen
# (zuerst Vorlagen kopieren: backup.example.sh -> backup.sh, backup.conf.example -> backup.conf)
bash ~/freiki-package/setup/backup.sh

# Wiederherstellen (interaktiv)
bash ~/freiki-package/setup/restore.sh
```

## Versionshistorie

Vollständige Historie in den Commit-Messages (`git log`). Auszug der Release-Meilensteine (Version aus `freiki-ui/package.json`):

**0.8.10** (2026-09-12)
- Multi-Doc jetzt auch bei Chat und Zusammenfassen nutzbar (nicht mehr nur im eigenen Werkzeug), Sequenz-Upload-Fix
- Stopp-Button für laufende Antworten, Scroll-Fix im Chatfenster
- Login-Rate-Limiter auf schlüsselbasierte Zähler umgestellt (Countdown-Anzeige bei Sperre statt geteiltem IP-Zähler)

**0.8.9** (2026-09-09)
- "Passwort vergessen": Selbstservice-Reset per E-Mail-Link

**0.8.8** (2026-09-07)
- Wissenskategorien: Unterkategorien ein-/ausklappbar (Fileexplorer-Stil)
- Admin- und Benutzerhandbuch auf aktuellen Stand nachgezogen
- Extras serverseitig nach Rolle gefiltert; AGPL-Quellcode-Link instanzspezifisch statt fest verdrahtet

**0.8.7** (2026-09-06)
- Formular-Chat: Kombifelder (exklusive Checkbox-Gruppen), Feld-Editor per Drag verschieb- und größenveränderbar
- Wissen-Suche: automatische Übersetzung fremdsprachiger Fragen vor dem Retrieval, NFC-Normalisierung gegen Umlaut-Dubletten
- Passkey-Registrierung erlaubt jetzt auch externe Sicherheitsschlüssel (YubiKey u. ä.)

**0.8.4** (2026-08-28)
- Breaking-News-Login-Hinweis, ziehbare Sidebar-Breite, vLLM-Kontext-Fix
- Wissen-Kategorien: Hierarchie-Unterstützung (Unterkategorie schaltet automatisch die Elternkategorie frei)
- GPU-Koordination (Lock-Hinweise im Chat bei Bild-/Musikgenerierung) von KorKI übernommen

**0.8.1** (2026-08-21)
- BGT-Zusatzmail mit 2FA-Anleitung, Musikgenerierung als Demo-Hinweis markiert
- Admin-Userliste: Spalte mit Anzahl freigeschalteter Wissensbereiche

**0.8.0** (2026-08-20)
- History-Leiste: mehrere gespeicherte Unterhaltungen statt nur einer pro Modus
- Admin-UI: einzelne Wissens-Dokumente löschen; Paperless-Sync bereinigt Dokument-Dubletten beim Re-Ingest
- Benutzerverwaltung und Prompt-Verwaltung ins Admin-Panel verschoben

**0.7.10** (2026-08-19)
- PPTX-Export: Vorlage zur Laufzeit wählbar (FreiKI-Basisvorlage, eigene Vorlagen per Admin-Upload oder generisch), Admin-Uploader für eigene Vorlagen
- Login-Härtung: A11y-Labels, Zugang-beantragen-Link ergänzt, `PAPERLESS_ADMIN_URL` aus dem öffentlichen HTML entfernt

**0.7.8** (2026-08-18)
- ChatService.js in 6 fokussierte Module aufgeteilt (764 → ~165 Zeilen)
- In-App Admin-Dashboard: Nutzungsstatistik-Verlauf, Prompt-Editor mit automatischer LLM-Übersetzung in alle 6 UI-Sprachen
- 3 KorKI-Verbesserungen nachgezogen (RAG-Temperatur, DB-Read-Optimierung, Username-Fix bei Health-Checks)

**0.7.7** (2026-08-18)
- index.html-Modularisierung abgeschlossen (Monolith in `public/js/` aufgeteilt)
- n8n-Ablösung: Paperless-Sync, Mattermost-Bots, Medienspiegel/Gesellschaftstrends, Berichts-Jobs nativ statt per n8n-Workflow
- Öffentliche Selbstregistrierung, Frontend-State-Kapselung, Indonesisch + Malagasy als Menüsprachen
- "Als PowerPoint"-Export, Testsuite umstrukturiert

**0.7.5** (2026-08-14)
- UI-Übersetzung (EN/FR/ES/RU) + eigene TTS-Stimmen je Sprache
- Scanner: APPDOC-Codes, EAN-Produktsuche, deterministische Aktionserkennung
- Selbstservice-Antwortsprache, Sicherheitshärtung (timing-safe API-Key-Vergleich, HNSW-Index)

**0.7.4** (2026-08-11)
- QR/Barcode-Scanner mit KI-Aktionsvorschlägen
- Passkey/WebAuthn, Formular-Chat (Scan → Felder markieren → ausfüllen → als PDF drucken)
- KI-Kennzeichnung nach EU AI Act für generierte Bilder, Vorlesen und Diagramme

**0.6.0** (2026-08-03)
- Bildgenerierung (FLUX-2-klein-4B), Mermaid-Diagramm-Rendering, IT-Sicherheitslage-Feature
- Wissen-Suche über alle zugänglichen Bereiche, konfigurierbare Menüreihenfolge

**0.5.0** (2026-07-17)
- Einheitliches SemVer-Schema über FreiKI/KorKI hinweg eingeführt
- Security-Härtung: HttpOnly-Session-Cookie statt JWT in localStorage, Liveness/Readiness-Split
- Zweite Vorlesen-Stimme (Kerstin), TTS auf speaches.ai umgestellt

Ältere Versionen (0.4.x und früher) liefen vor Einführung des einheitlichen Versionsschemas.

## Lokale Entwicklung

```bash
# Voraussetzungen: Node.js, Docker, Docker Compose

cd freiki-ui
npm install
node server.js   # Startet den Express-Server lokal (braucht laufendes Postgres + .env)

# Statische Assets (public/) mit korrektem Pfad voransehen:
npx serve --directory public
```
