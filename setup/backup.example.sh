#!/bin/bash
# FreiKI Backup (Vorlage). Kopieren nach setup/backup.sh und setup/backup.conf anlegen.
# Ablauf: Configs + PostgreSQL-Dump + Volumes -> zstd -> GPG-Verschlüsselung -> rsync zum
# Backup-Speicher -> alte Generationen löschen. Bei Fehlern Mail an NOTIFY_EMAIL.
set -euo pipefail

CONF="$(dirname "$0")/backup.conf"
[ -f "$CONF" ] || { echo "Fehler: ${CONF} fehlt (Vorlage: backup.conf.example)" >&2; exit 1; }
# shellcheck disable=SC1090
source "$CONF"

BACKUP_DATE=$(date +%Y-%m-%d_%H-%M)
BACKUP_DIR="${BACKUP_ROOT}/freiki-${BACKUP_DATE}"
BACKUP_FILE="${BACKUP_ROOT}/freiki-backup-${BACKUP_DATE}.tar.zst"
SSH_OPTS="-o IdentitiesOnly=yes -i ${BACKUP_KEY} -o StrictHostKeyChecking=accept-new"

# .env enthält teils unquotierte Werte mit Leerzeichen -> nicht sourcen, gezielt auslesen
get_env() { grep -m1 "^$1=" "${STACK_DIR}/.env" | cut -d'=' -f2-; }
POSTGRES_USER=$(get_env POSTGRES_USER)
SMTP_HOST=$(get_env SMTP_HOST)
SMTP_PORT=$(get_env SMTP_PORT)
SMTP_USER=$(get_env SMTP_USER)
SMTP_PASS=$(get_env SMTP_PASS)
SMTP_FROM=$(get_env SMTP_FROM)

FAILURES=()

log() {
  echo "[$(date +'%Y-%m-%d %H:%M:%S')] $1" | tee -a "$LOG_FILE" || true
}
export -f log
export LOG_FILE

notify() {
  local subject="$1" message="$2"
  python3 - "$SMTP_HOST" "$SMTP_PORT" "$SMTP_USER" "$SMTP_PASS" "$SMTP_FROM" "$NOTIFY_EMAIL" "$subject" "$message" "$SMTP_HELO_HOSTNAME" << 'PYEOF' || log "WARNUNG: Mail-Benachrichtigung fehlgeschlagen"
import smtplib, sys
from email.mime.text import MIMEText
from email.utils import formatdate, make_msgid
host, port, user, pw, sender, rcpt, subject, message, helo = sys.argv[1:10]
msg = MIMEText(message)
msg['Subject'] = subject
msg['From'] = sender
msg['To'] = rcpt
msg['Date'] = formatdate(localtime=True)
msg['Message-ID'] = make_msgid()
s = smtplib.SMTP(host, int(port), local_hostname=helo, timeout=15)
s.starttls()
s.login(user, pw)
s.sendmail(sender, [rcpt], msg.as_string())
s.quit()
PYEOF
}

cleanup_remote() {
  local listing old_files f
  listing=$(sftp $SSH_OPTS -b <(printf 'cd %s\nls -1\n' "${BACKUP_REMOTE_DIR}") "${BACKUP_USER}@${BACKUP_SFTP_HOST}" 2>/dev/null) \
    || { log "WARNUNG: Remote-Listing fehlgeschlagen, überspringe Bereinigung"; return; }
  old_files=$(echo "$listing" | grep -E '^freiki-backup-.*\.tar\.zst\.gpg$' | sort | head -n -"${MAX_BACKUPS}" || true)
  if [ -z "$old_files" ]; then
    log "   Keine alten Backups zu löschen."
    return
  fi
  while IFS= read -r f; do
    [ -z "$f" ] && continue
    log "   Lösche altes Backup: $f"
    sftp $SSH_OPTS -b <(printf 'cd %s\nrm %s\nrm %s.sha256\n' "${BACKUP_REMOTE_DIR}" "$f" "$f") "${BACKUP_USER}@${BACKUP_SFTP_HOST}" \
      || { log "   Fehler beim Löschen von $f"; FAILURES+=("cleanup:$f"); }
  done <<< "$old_files"
}

# --- Backup ---
log "=== FreiKI Backup ${BACKUP_DATE} ==="
mkdir -p "$BACKUP_DIR"
START_TIME=$(date +%s)

log "-> Configs sichern..."
if ! rsync -a --exclude='node_modules' --exclude='.git' "$STACK_DIR/" "$BACKUP_DIR/freiki-package/"; then
  log "FEHLER: Configs-Sync fehlgeschlagen"
  FAILURES+=("configs")
fi

log "-> PostgreSQL Dump..."
if ! docker exec "${POSTGRES_CONTAINER}" pg_dumpall -U "${POSTGRES_USER}" --no-role-passwords --clean --if-exists \
    | gzip > "$BACKUP_DIR/postgres-dumpall.sql.gz"; then
  log "FEHLER: PostgreSQL-Dump fehlgeschlagen"
  FAILURES+=("postgres-dump")
fi

log "-> Volumes sichern..."
FAIL_MARKER="$BACKUP_DIR/.volume-failures"
: > "$FAIL_MARKER"
printf "%s\n" "${BACKUP_VOLUMES[@]}" | xargs -P 4 -I {} bash -c '
  set -o pipefail
  log "   {}..."
  docker run --rm -v {}:/data alpine tar c /data 2>/dev/null | zstd -T1 -9 -o "'"$BACKUP_DIR"'/{}.tar.zst" \
    || { log "   Fehler bei {}"; echo "{}" >> "'"$FAIL_MARKER"'"; }
'
while IFS= read -r vol; do
  [ -z "$vol" ] && continue
  FAILURES+=("volume:$vol")
done < "$FAIL_MARKER"
rm -f "$FAIL_MARKER"

log "-> Packen..."
if ! tar c -C "$BACKUP_ROOT" "freiki-${BACKUP_DATE}" | zstd -T0 -19 -o "$BACKUP_FILE"; then
  log "FEHLER: Packen fehlgeschlagen"
  FAILURES+=("pack")
fi

log "-> Backup verschlüsseln (GPG, Public Key)..."
ENC_FILE="${BACKUP_FILE}.gpg"
if [ -f "$BACKUP_FILE" ] && gpg --batch --yes --trust-model always --recipient "$GPG_RECIPIENT" --output "$ENC_FILE" --encrypt "$BACKUP_FILE"; then
  rm -f "$BACKUP_FILE"
else
  log "FEHLER: Verschlüsselung fehlgeschlagen – kein Upload, um keine Klartextdaten zu übertragen"
  FAILURES+=("gpg-encrypt")
  ENC_FILE=""
fi

if [ -n "$ENC_FILE" ]; then
  log "-> Prüfsumme berechnen..."
  sha256sum "$ENC_FILE" > "$ENC_FILE.sha256" || FAILURES+=("checksum")

  log "-> Übertragen zum Backup-Speicher (rsync, Key-Auth)..."
  if ! rsync -e "ssh $SSH_OPTS" "$ENC_FILE" "$ENC_FILE.sha256" "${BACKUP_USER}@${BACKUP_RSYNC_HOST}:${BACKUP_REMOTE_DIR}/"; then
    log "FEHLER: Upload fehlgeschlagen"
    FAILURES+=("upload")
  fi
else
  log "-> Upload übersprungen (keine verschlüsselte Datei vorhanden)"
fi

log "-> Aufräumen (lokal)..."
rm -rf "$BACKUP_DIR"
rm -f "$BACKUP_FILE" "${ENC_FILE:-}" "${ENC_FILE:+$ENC_FILE.sha256}" 2>/dev/null || true

log "-> Alte Backups auf dem Backup-Speicher bereinigen..."
cleanup_remote

DURATION=$(( $(date +%s) - START_TIME ))

if [ "${#FAILURES[@]}" -eq 0 ]; then
  log "=== Backup erfolgreich abgeschlossen (Dauer: ${DURATION}s) ==="
  if [ "${NOTIFY_ON_SUCCESS:-false}" = "true" ]; then notify "FreiKI Backup erfolgreich" "FreiKI Backup ${BACKUP_DATE} abgeschlossen (Dauer: ${DURATION}s)."; fi
else
  log "=== Backup FEHLGESCHLAGEN (Dauer: ${DURATION}s): ${FAILURES[*]} ==="
  notify "FreiKI Backup fehlgeschlagen" "FreiKI Backup ${BACKUP_DATE} hatte Fehler: ${FAILURES[*]}. Prüfe ${LOG_FILE}."
  exit 1
fi
