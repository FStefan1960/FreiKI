# FreiKI – Disaster Recovery & Restore

Diese Anleitung gilt für jede FreiKI-Instanz (Referenzimplementierung oder abgeleitete Instanz). Die Skripte liegen als Vorlagen im Repository: `setup/backup.example.sh`, `setup/restore.example.sh` und `setup/backup.conf.example`.

---

## Übersicht

Empfohlen wird ein **täglicher, verschlüsselter Vollbackup** auf einen externen Speicher (SFTP/rsync-fähig, z. B. ein Storage-Angebot Ihres Hosters). Ziel, Benutzer und SSH-Schlüssel tragen Sie in `setup/backup.conf` ein. Diese Datei und die produktiven Skripte `setup/backup.sh` / `setup/restore.sh` stehen in der `.gitignore` und gehören nicht ins Repository.

Empfehlungen:
- **Eigener Unterordner je Instanz** und **eigener SSH-Key je Server** (dediziert, nicht für andere Zwecke geteilt, einzeln widerrufbar).
- Authentifizierung per Key, kein Passwort im Skript.
- Aufbewahrung: 7 Generationen (konfigurierbar über `MAX_BACKUPS`).

Das Backup enthält:
- Alle Docker-Volumes (Datenbank, Paperless, ggf. Mattermost, Mailserver, Caddy, Kuma u. a.)
- PostgreSQL-Dump (logisch, `pg_dumpall`)
- Stack-Konfiguration (`docker-compose.yml`, `.env`, Caddy, Prompts, `src/`-Code)

Lokale LLM-Modell-Volumes (z. B. `vllm_cache`, `embedding_cache`) sollten Sie ausschließen: Sie sind neu herunterladbar, enthalten keine Nutzerdaten und sind unnötig groß.

Format: `.tar.zst` (zstd-komprimiert, nicht `.tar.gz`/gzip). Transport: `rsync` für Up-/Download (deutlich schneller als SFTP), `sftp` fürs Auflisten/Löschen alter Backups (bei Speicherprodukten mit eingeschränktem SSH-Zugang, die keine Shell erlauben, sondern nur die rsync/sftp-Subsysteme).

**Verschlüsselung:** Bevor das Backup hochgeladen wird, verschlüsselt `backup.sh` es per GPG (Public-Key-Verfahren, Empfänger über den Fingerprint in `backup.conf`). Auf dem Backup-Speicher liegen daher nur `.tar.zst.gpg`-Dateien, nie Klartext. **Der private Schlüssel gehört niemals auf einen Server**, sondern an einen sicheren Ort außerhalb (z. B. Tresor oder Passwortmanager der verantwortlichen Person). Ohne ihn ist kein Restore möglich, sichern Sie ihn daher doppelt.

---

## Szenario 1: Einzelnen Dienst wiederherstellen

Wenn nur ein Dienst defekt ist (z. B. Paperless-Daten weg):

```bash
# Backup vom Backup-Speicher holen (Variablen aus setup/backup.conf)
rsync -e "ssh -i ~/.ssh/backup_key -o IdentitiesOnly=yes" \
  ${BACKUP_USER}@${BACKUP_RSYNC_HOST}:${BACKUP_REMOTE_DIR}/freiki-backup-DATUM.tar.zst.gpg /tmp/

# Entschlüsseln (privaten Schlüssel vorher per "gpg --import" einspielen, siehe Übersicht)
gpg --batch --yes --output /tmp/freiki-backup-DATUM.tar.zst --decrypt /tmp/freiki-backup-DATUM.tar.zst.gpg

zstd -d /tmp/freiki-backup-DATUM.tar.zst -o /tmp/freiki-backup-DATUM.tar
tar xf /tmp/freiki-backup-DATUM.tar -C /tmp/
BACKUP_DIR=/tmp/freiki-DATUM

# Dienst stoppen (Beispiel: Paperless)
cd ~/freiki-package && docker compose stop paperless

# Volume zurückspielen (Volume-Datei ist ebenfalls .tar.zst, zuerst auf dem Host entpacken —
# der Alpine-Container hat kein zstd, siehe zstd-Pfad-Hinweis unten)
# Beispiel: Paperless-Redis-Volume
zstd -d "${BACKUP_DIR}/freiki-package_paperless_redis.tar.zst" -o "${BACKUP_DIR}/freiki-package_paperless_redis.tar"
docker run --rm \
  -v freiki-package_paperless_redis:/data \
  -v ${BACKUP_DIR}:/backup \
  alpine sh -c "cd /data && tar xf /backup/freiki-package_paperless_redis.tar"

# Dienst starten
docker compose start paperless
```

---

## Szenario 2: Vollständiger Restore (Server-Totalausfall)

### Voraussetzungen

- Neuer Server mit Ubuntu 22.04+, Docker + Docker Compose installiert
- SSH-Key `~/.ssh/backup_key` vorhanden (bei komplettem Serververlust: neuen Key generieren und beim Anbieter des Backup-Speichers als neuen SSH-Schlüssel hinterlegen — der alte Key ist mit dem alten Server verloren)
- `zstd`, `rsync`, `sftp`, `python3`, `gpg` installiert (Standard bei Ubuntu, ggf. `apt install zstd gnupg`)
- Privater GPG-Schlüssel importiert: `gpg --import freiki-backup-PRIVATE-KEY.asc` (die Datei liegt nur an Ihrem sicheren Ort, siehe Übersicht, und muss von dort mitgebracht werden)

### Schritt 1: Restore-Script holen und ausführen

**Kein GitHub nötig.** Das Backup selbst enthält bereits eine vollständige Kopie des Stack-Verzeichnisses (`docker-compose.yml`, Dockerfiles, `.env`, `src/`, Prompts — alles außer `node_modules`/`.git`, siehe `backup.sh`). `restore.sh` erkennt einen leeren `~/freiki-package` und legt ihn direkt aus dem Backup an; Docker baut die Images beim ersten Start selbst neu. Das Script selbst braucht also nur eine Kopie von sich selbst auf dem neuen Server, z. B. per `scp` aus einer Kopie Ihres Repositorys (`setup/restore.sh` und `setup/backup.conf`) — GitHub-Zugriff ist für den Restore selbst nicht erforderlich.

```bash
bash ~/restore.sh
```

Das Script:
1. Listet verfügbare Backups auf dem Backup-Speicher auf (per SFTP)
2. Lädt das gewählte Backup per `rsync` herunter, entschlüsselt es (`gpg`) und entpackt es (`zstd` + `tar`)
3. Legt `~/freiki-package` aus dem Backup an, falls es noch nicht existiert (frischer Server) — sonst wie gehabt: Stack stoppen, Configs zur Prüfung in `~/freiki-package-restore` legen, auf Bestätigung übernehmen
4. Spielt alle Volumes zurück (roher Volume-Restore, **nicht** der SQL-Dump — der liegt nur als manueller Fallback im Backup, siehe unten)
5. Baut die Images neu und startet den Stack (`docker compose up -d --build`)

### Schritt 3: Nach dem Restore prüfen

- [ ] App-UI erreichbar
- [ ] Mattermost erreichbar (falls eingesetzt)
- [ ] Paperless intern erreichbar (`http://localhost:3005`)
- [ ] Native Jobs aktiv (Logs überprüfen: `docker logs -f freiki-ui | grep -i job`)
- [ ] Mailserver läuft: `docker logs Mailserver`
- [ ] `/api/health` liefert `"status":"healthy"`
- [ ] Uptime Kuma zeigt alle Dienste grün
- [ ] Logos (`app-header.png`, `app-icon-192.png`) korrekt — müssen ggf. manuell kopiert werden, da nicht im Repo

### Schritt 4: DNS prüfen (bei neuer Server-IP)

Domain-Records je Instanz (siehe `README.md` → Instanz-Hierarchie) auf die neue Server-IP zeigen lassen. Bei FreiKI z. B. `app`, `chat`, `mail`, `paperless` unter `freiki.com`.

---

## PostgreSQL manuell wiederherstellen

Nur als Fallback, falls der rohe Volume-Restore nicht funktioniert (z. B. Postgres-Versionswechsel):

```bash
# Einzelne Datenbank aus dem Dump extrahieren (Beispiel: paperless-Datenbank)
zcat postgres-dumpall.sql.gz | grep -A 999999 '\\connect paperless' > paperless.sql

# Einspielen
docker exec -i PostgreSQL psql -U freiki_user -d postgres < paperless.sql
```

Andere Datenbanknamen je nach Instanz: `freiki` (App-Daten/RAG), `paperless`, `mattermost` (falls eingesetzt).

---

## Backup manuell auslösen

```bash
bash ~/freiki-package/setup/backup.sh
```

Fehler werden über ein `FAILURES`-Array getrackt und per Mail gemeldet (`notify()`-Funktion im Skript) — ein Backup, das nur teilweise gelungen ist, meldet sich explizit als fehlgeschlagen, statt stillschweigend "erfolgreich" zu behaupten.

---

## Backup-Integrität prüfen

```bash
# Dateiliste und Größen auf dem Backup-Speicher
sftp -i ~/.ssh/backup_key -o IdentitiesOnly=yes ${BACKUP_USER}@${BACKUP_SFTP_HOST} << 'EOF'
cd ${BACKUP_REMOTE_DIR}
ls -la
EOF

# Prüfsumme verifizieren (liegt als .sha256 neben jedem Backup, bezieht sich auf die
# verschlüsselte .gpg-Datei, da die Prüfsumme nach der GPG-Verschlüsselung berechnet wird)
sha256sum -c freiki-backup-DATUM.tar.zst.gpg.sha256
```

---

*Fragen und Support: admin@freiki.com*
