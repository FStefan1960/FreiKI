# FreiKI Compliance-Paket

Stand: 13.07.2026

Dieses Verzeichnis ist für die Übergabe einer FreiKI-Instanz an den jeweiligen Betreiber bestimmt.
Der Betreiber mietet oder kauft die Infrastruktur selbst und entscheidet selbst über lokalen GPU-
oder API-Betrieb. Installation, Branding und Support sind Dienstleistungen; die Rechte an den
eingebundenen Programmen richten sich weiterhin nach deren jeweiligen Lizenzen.

## Enthaltene Unterlagen

- [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md): Drittanbieter, Lizenzen,
  Nutzungshinweise und Quellen
- [`COMPONENT_VERSIONS.md`](COMPONENT_VERSIONS.md): produktiv festgestellte Versionen,
  Images, Digests und Quellcode-Links
- [`IMAGE_DIGESTS.txt`](IMAGE_DIGESTS.txt): kopierbare OCI-Referenzen zur eindeutigen
  Identifikation der geprüften Images
- [`NPM_DEPENDENCIES.md`](NPM_DEPENDENCIES.md): vollständige, aus `package-lock.json`
  abgeleitete Laufzeit-Abhängigkeitsliste

## Übergabecheckliste

1. Diese Unterlagen zusammen mit der Instanz übergeben.
2. Dem Betreiber Zugriff auf den FreiKI-Quellstand und die Konfigurationsvorlagen geben.
3. API-Konten, API-Schlüssel und Abrechnung direkt auf den Betreiber einrichten.
4. Container nach Möglichkeit direkt aus den offiziellen Registries beziehen lassen.
5. In der produktiven Compose-Datei die Referenzen aus `IMAGE_DIGESTS.txt` verwenden.
6. Kundenlogos nur mit dokumentierter Nutzungsberechtigung einbinden.
7. Lizenz- und Copyright-Hinweise in Drittanbieter-Oberflächen nicht entfernen.
8. Bei Änderungen an AGPL-Komponenten den geänderten korrespondierenden Quellcode
   den Netzwerknutzern kostenlos anbieten.

## Lizenz des FreiKI-Eigencodes

Seit 12.07.2026 liegt eine [`LICENSE`](../LICENSE) im Repository-Root: **GNU Affero General
Public License v3.0 or later (AGPL-3.0-or-later)**, Copyright Frank Stefan. Damit gilt der
FreiKI-Eigencode als Open Source im Sinne der AGPL — wichtigste Konsequenz für den Betrieb:
**wer eine modifizierte Version über ein Netzwerk (z. B. als installierte Instanz) öffentlich
zugänglich macht, muss den Nutzern dieser Instanz den zugehörigen, geänderten Quellcode
anbieten** (Abschnitt 13 AGPLv3). Installation, Branding, Hosting und Support bleiben
unabhängig davon Dienstleistungen, die separat vertraglich geregelt werden können.

**Repo-Struktur:** `github.com/FStefan1960/FreiKI` ist die Mutterinstanz und seit 12.07.2026
öffentlich — das ist das für §13 AGPLv3 maßgebliche Quellcode-Repository. Abgeleitete Instanzen (z. B. `KorKI`)
sind davon abgeleitete, private Kundeninstanzen mit eigenem Branding/eigener Konfiguration;
ihre Repos bleiben privat. Der App-Footer aller Instanzen verlinkt einheitlich auf das
öffentliche FreiKI-Repo. Jede Kundeninstanz startet als Kopie des FreiKI-Stands und wird dem
Betreiber laut Übergabecheckliste (Punkt 2) direkt vollständig übergeben — instanzspezifische
Anpassungen (z. B. `freiki-ui/public/index.html`, bewusst in keinem der Repos versioniert)
gehen damit ohnehin an den Betreiber, unabhängig vom Footer-Link. Kein offenes Restrisiko.

## Vor einer Kundenübergabe noch zu entscheiden

- **ARASAAC:** Die Piktogramme stehen unter `CC BY-NC-SA 4.0`. Vor Einbindung in eine
  entgeltlich installierte oder vertriebsnahe Instanz ist eine schriftliche Genehmigung für
  den konkreten Einsatz einzuholen oder das Modul zu deaktivieren.

## Bewusste Betriebsentscheidungen

- **Mattermost ohne eigenen zweiten Faktor:** Mattermost läuft ohne separate 2FA/TOTP-Absicherung
  für den Login. Das Risiko wird als vertretbar eingestuft, da Mattermost hinter derselben
  Netzwerkgrenze wie die übrige Infrastruktur liegt und der primäre FreiKI-App-Login bereits
  eigenes 2FA/TOTP bietet. Bei einer Kundenübergabe an einen Betreiber mit höherem
  Schutzbedarf sollte diese Einschätzung neu geprüft werden.

## Pflege

Die Dateien dokumentieren einen technischen Snapshot und müssen bei jedem Image- oder
Abhängigkeitsupdate neu erzeugt beziehungsweise geprüft werden. Besonders bewegliche Tags wie
`latest`, `7`, `8` oder `pg16` dürfen nicht ohne erneute Lizenzprüfung übernommen werden.

Die Original-Lizenztexte und Bedingungen der Rechteinhaber gehen dieser Zusammenfassung vor.
Dieses Paket ist eine technische Dokumentation und keine Rechtsberatung.
