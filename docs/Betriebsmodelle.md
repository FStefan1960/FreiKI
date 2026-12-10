# FreiKI – Betriebsmodelle und Vorhaben

FreiKI ist Open-Source-Software (AGPL-3.0-or-later). Wer die Instanz betreibt, ist nicht festgelegt. Diese Seite beschreibt, welche Modelle heute möglich sind und was als Nächstes erarbeitet wird.

## Heute möglich

| Modell | Beschreibung | Verantwortlich für Betrieb |
|---|---|---|
| **Eigenbetrieb** | Die IT-Abteilung des Trägers installiert und betreut die Instanz selbst. | Träger |
| **Betrieb durch Dienstleister** | Ein Freelancer oder Systemhaus installiert und betreut die Instanz im Auftrag. Der Dienstleister ist jederzeit austauschbar, weil Code und Dokumentation offen sind. | Träger (Auftragsverarbeitung mit dem Dienstleister) |
| **Referenzinstanz** | FreiKI selbst dient als Demo und als Kopierschablone. | Projekt |

## Vorhaben: Gemeinschaftsinstanz für mehrere Träger

Für kleinere Träger ist eigene Hardware, insbesondere eine GPU für lokale Sprachmodelle, wirtschaftlich oft nicht darstellbar. Angestrebt wird deshalb ein Modell, bei dem sich mehrere Träger eine Instanz teilen („Software as a Service“ auf offener Grundlage), ohne dass dafür Datensouveränität aufgegeben wird.

Zu klären und zu entwickeln sind insbesondere:

- **Rechtliche Grundlagen:** Rollenverteilung nach DSGVO (Auftragsverarbeitung oder gemeinsame Verantwortung nach Art. 26), Vertragsmuster zwischen Betreiber und Trägern, Regelungen zu Berufsgeheimnisträgern und besonderen Datenkategorien (Art. 9 DSGVO), Einordnung nach der EU-KI-Verordnung, Haftung und Verfügbarkeit.
- **Technische Mandantentrennung:** Trennung von Wissensbereichen, Benutzern und Dokumenten je Träger, nachweisbare Datentrennung, Protokollierung.
- **Betreibermodell:** Wer betreibt die gemeinsame Instanz, wie werden Kosten fair geteilt, was gilt bei Betreiberwechsel (Portabilität der Daten)?
- **Übergabefähigkeit:** Jeder Träger muss seine Daten und Konfiguration jederzeit vollständig mitnehmen und in eine eigene Instanz überführen können.

Die Ergebnisse (Vertragsmuster, Checklisten, technische Konzepte) sollen wie der Code offen veröffentlicht werden, damit weitere Träger und Betreiber sie nutzen können.

## Erfahrungen aus Einführungen

Erfahrungen aus Einführungen bei weiteren Trägern (Anforderungen, Stolpersteine, Schulungsbedarf) fließen in Dokumentation, Schnellstart und Schulungsmaterial zurück.

## Stand

Dies ist eine Beschreibung von Vorhaben, keine Zusage. Aktueller Stand und Fragen: admin@freiki.com.
