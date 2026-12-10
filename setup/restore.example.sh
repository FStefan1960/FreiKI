#!/bin/bash
set -euo pipefail

# FreiKI Restore (Vorlage). Kopieren nach setup/restore.sh; setup/backup.conf muss vorhanden sein
# (dieselbe Konfiguration wie für backup.sh). Der PRIVATE GPG-Schlüssel muss vorher importiert sein.
CONF="$(dirname "$0")/backup.conf"
[ -f "$CONF" ] || { echo "Fehler: ${CONF} fehlt (Vorlage: backup.conf.example)" >&2; exit 1; }
# shellcheck disable=SC1090
source "$CONF"
SSH_OPTS="-o IdentitiesOnly=yes -i ${BACKUP_KEY} -o StrictHostKeyChecking=accept-new"
PG_USER="$(grep -m1 '^POSTGRES_USER=' "${STACK_DIR}/.env" 2>/dev/null | cut -d= -f2- || true)"
PG_USER="${PG_USER:-postgres}"

echo "=== FreiKI Restore ==="
echo ""

# ── Verfügbare Backups anzeigen ──
echo "Verfügbare Backups auf dem Backup-Speicher:"
sftp $SSH_OPTS -b <(printf 'cd %s\nls -1\n' "${BACKUP_REMOTE_DIR}") "${BACKUP_USER}@${BACKUP_SFTP_HOST}" | grep -E '\.tar\.zst\.gpg$'
echo ""
read -p "Backup-Dateiname eingeben (z.B. freiki-backup-2026-01-31_03-00.tar.zst.gpg): " BACKUP_FILE

# ── Backup herunterladen (rsync, schneller als SFTP) ──
echo "-> Backup herunterladen..."
rsync -e "ssh $SSH_OPTS" "${BACKUP_USER}@${BACKUP_RSYNC_HOST}:${BACKUP_REMOTE_DIR}/${BACKUP_FILE}" "/tmp/${BACKUP_FILE}"

# ── Entschlüsseln (GPG) ──
echo "-> Entschlüsseln (GPG, benötigt importierten privaten Schlüssel)..."
DEC_FILE="${BACKUP_FILE%.gpg}"
gpg --batch --yes --output "/tmp/${DEC_FILE}" --decrypt "/tmp/${BACKUP_FILE}"
rm -f "/tmp/${BACKUP_FILE}"

# ── Entpacken (zstd) ──
echo "-> Entpacken..."
zstd -d -f "/tmp/${DEC_FILE}" -o "/tmp/${DEC_FILE%.zst}"
tar xf "/tmp/${DEC_FILE%.zst}" -C /tmp/
rm -f "/tmp/${DEC_FILE%.zst}"
BACKUP_DIR="/tmp/$(basename "${DEC_FILE}" .tar.zst)"

STACK_EXISTED=false
[ -d "${STACK_DIR}" ] && STACK_EXISTED=true

# ── Stack stoppen (muss vor dem Volume-Restore passieren, sonst droht Korruption) ──
if $STACK_EXISTED; then
    echo "-> Docker-Stack stoppen..."
    cd "${STACK_DIR}" && docker compose down
fi

# ── Configs wiederherstellen ──
echo "-> Configs wiederherstellen..."
if $STACK_EXISTED; then
    cp -r "${BACKUP_DIR}/freiki-package" "${STACK_DIR}-restore"
    echo "   Configs liegen in ${STACK_DIR}-restore – bitte manuell prüfen!"
    echo ""
    read -p "Configs jetzt automatisch übernehmen? (j/N): " CONFIRM
    if [[ "$CONFIRM" == "j" || "$CONFIRM" == "J" ]]; then
        cp -r "${STACK_DIR}-restore"/* "${STACK_DIR}/"
        echo "   Configs übernommen."
    fi
else
    # Kein git clone nötig: das Backup enthält bereits eine vollständige Kopie des
    # Stack-Verzeichnisses (docker-compose.yml, Dockerfiles, .env, src/, prompts/ --
    # alles außer node_modules/.git, siehe backup.sh). Docker baut die Images beim
    # ersten "up" selbst neu.
    echo "   ${STACK_DIR} existiert noch nicht (frischer Server) – übernehme Backup-Configs direkt."
    mkdir -p "$(dirname "${STACK_DIR}")"
    cp -r "${BACKUP_DIR}/freiki-package" "${STACK_DIR}"
fi

# ── Docker Volumes wiederherstellen (EINZIGE Postgres-Restore-Methode – roh, bei gestopptem Stack) ──
# Hinweis: postgres-dumpall.sql.gz liegt zusätzlich im Backup, wird hier bewusst NICHT
# verwendet (würde bei parallelem Volume-Restore zu Korruption führen). Nur als manueller
# Fallback gedacht, falls der rohe Volume-Restore mal nicht funktioniert (z.B. PG-Versionswechsel):
#   zcat "${BACKUP_DIR}/postgres-dumpall.sql.gz" | docker exec -i PostgreSQL psql -U ${PG_USER} -d postgres
echo "-> Volumes wiederherstellen..."
for VOLUME in "${BACKUP_VOLUMES[@]}"; do
    ZSTFILE="${BACKUP_DIR}/${VOLUME}.tar.zst"
    if [ -f "${ZSTFILE}" ]; then
        echo "   ${VOLUME}..."
        # zstd läuft hier bewusst auf dem HOST (nicht im Container, siehe backup.sh-Notiz zum
        # zstd-Pfad-Bug) -- Ergebnis ist ein normales .tar, das der Alpine-Container ohne
        # zstd-Unterstützung einfach mit "tar xf" einlesen kann.
        zstd -d -f "${ZSTFILE}" -o "${BACKUP_DIR}/${VOLUME}.tar"
        docker volume create ${VOLUME} >/dev/null 2>&1 || true
        docker run --rm \
            -v ${VOLUME}:/data \
            -v "${BACKUP_DIR}":/backup \
            alpine sh -c "rm -rf /data/..?* /data/.[!.]* /data/* 2>/dev/null; cd /data && tar xf /backup/${VOLUME}.tar"
        rm -f "${BACKUP_DIR}/${VOLUME}.tar"
    else
        echo "   WARNUNG: ${VOLUME} nicht im Backup gefunden – übersprungen."
    fi
done

# ── Stack bauen und starten ──
echo "-> Stack bauen und starten..."
cd "${STACK_DIR}" && docker compose up -d --build

echo "-> Warte auf Postgres..."
sleep 10

# ── Aufräumen ──
echo "-> Aufräumen..."
rm -rf "${BACKUP_DIR}"
rm -f "/tmp/${BACKUP_FILE}"
if [ -d "${STACK_DIR}-restore" ]; then
    echo "   Hinweis: ${STACK_DIR}-restore liegt noch da (Configs-Kopie), bei Bedarf manuell löschen."
fi

echo ""
echo "=== Restore abgeschlossen ==="
echo "Bitte prüfen:"
echo "  - die Weboberfläche Ihrer Instanz (APP_URL)"
echo "  - Uptime Kuma für Dienststatus"
