# FreiKI – Schnellstart für IT-Abteilungen

Diese Seite beantwortet drei Fragen: **Was brauche ich? Wie komme ich zu einer laufenden Instanz? Wo finde ich Hilfe?** Details stehen im [Adminhandbuch](Adminhandbuch.md) und in der Anleitung [Neue Instanz aufsetzen](Neue-Instanz-Setup.md).

FreiKI steht unter der Lizenz **AGPL-3.0-or-later**. Sie dürfen das System frei betreiben, anpassen und weitergeben. Es braucht keinen Vertrag mit dem Ersteller.

---

## 1. Was Sie brauchen

**Kenntnisse:** Linux-Grundlagen, Docker/Docker Compose, DNS und HTTPS. Das Team muss keine KI-Spezialisten stellen: Das Sprachmodell wird als fertiger Dienst angebunden.

**Server (Richtwerte, abhängig von Nutzerzahl und gewählten Bausteinen; bitte an Ihrer Umgebung prüfen):**

| Variante | Geeignet für | Hardware | Sprachmodell |
|---|---|---|---|
| **A: ohne eigene GPU** | Einstieg, Demo, kleine Träger | Linux-Server oder VPS, mehrere CPU-Kerne, ausreichend RAM für die Container (Datenbank, Web-App, optional Paperless/Mailserver/Mattermost) und SSD-Speicher für Dokumente | externer Dienst über eine OpenAI-kompatible Schnittstelle (z. B. DeepInfra oder Mistral); die Wahl des Anbieters bestimmt, welche Daten das Haus verlassen |
| **B: mit eigener GPU** | Betrieb ohne jede externe Datenübertragung | wie A, zusätzlich eine NVIDIA-GPU mit ausreichend VRAM; Referenz: Ein 27-Milliarden-Parameter-Modell in 4-Bit-Quantisierung (AWQ) belegt in einer produktiven Instanz rund 33 GB VRAM | lokal über vLLM, Modellgewichte werden einmalig heruntergeladen |

Optionale Bausteine (Bildgenerierung, Musik, Sprachausgabe/-erkennung) erhöhen den Bedarf, sind aber nicht nötig, um Chat und Wissensbereiche zu betreiben.

**Außerdem:** eine eigene Domain, ein Mailkonto für den Versand (oder der mitgelieferte Mailserver), ein externer Speicher für verschlüsselte Backups.

> Die Kosten- und Hardwarefrage ist für kleine Träger oft die größte Hürde. Betriebsmodelle, bei denen sich mehrere Träger eine Instanz teilen, sind in [Betriebsmodelle](Betriebsmodelle.md) beschrieben.

---

## 2. Von null zur laufenden Instanz

```bash
# 1. Repository holen (öffentlich, kein Zugang nötig)
git clone https://github.com/FStefan1960/FreiKI.git ~/freiki-package
cd ~/freiki-package

# 2. Geführte Einrichtung (legt .env, Textdateien, Wissensbereiche und Caddy-Konfiguration an)
bash setup/provision.sh

# 3. Compose-Datei aus der Vorlage anpassen (nicht benötigte Dienste entfernen)
cp docker-compose.example.yml docker-compose.yml
nano docker-compose.yml

# 4. Starten und bereitstellen
docker compose up -d
bash setup/deploy.sh <git-sha>

# 5. Ersten Administrator anlegen
bash setup/create-admin.sh <benutzername> <passwort>
```

Danach: Branding in der Admin-Oberfläche (`/admin/config`), Wissensbereiche anlegen ([Anleitung als PDF](FreiKI-Wissensbereich-anlegen.pdf)), DNS/DKIM für den Mailserver prüfen, **Backup einrichten** (siehe [Restore-Anleitung](Restore-Anleitung.md)).

Die vollständige Checkliste mit allen Entscheidungen steht in [Neue-Instanz-Setup.md](Neue-Instanz-Setup.md#3-checkliste-neue-instanz).

---

## 3. Betrieb ohne den Ersteller

- **Update:** `git pull`, danach `bash setup/deploy.sh <git-sha>`. Die Version steht in `freiki-ui/package.json`.
- **Tests:** `cd freiki-ui && npm ci && node --test tests/unit`
- **Wiederherstellung:** [Restore-Anleitung](Restore-Anleitung.md); die Backup-Skripte liegen als Vorlagen bei (`setup/backup.example.sh`).
- **Anpassen:** Der Code ist modular (`freiki-ui/src/`, siehe README). Moderne KI-Werkzeuge können den Quelltext einlesen und gezielte Änderungen vorschlagen, die Sie anschließend testen.
- **Datenschutz-Unterlagen:** Entwürfe für DSFA, AVV und die Einordnung nach EU-KI-Verordnung liegen unter `docs/` und `compliance/`; sie müssen von Ihrer Datenschutzstelle auf Ihre Einrichtung angepasst werden.

---

## 4. Hilfe

- Fehler und Wünsche: [GitHub Issues](https://github.com/FStefan1960/FreiKI/issues)
- Sicherheitsmeldungen: siehe [`SECURITY.md`](../SECURITY.md)
- Einführung, Schulung und Support auf Anfrage: **admin@freiki.com**
