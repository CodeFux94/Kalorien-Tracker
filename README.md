# Kalorien Tracker (PWA)

Persönliche Kalorien Tracker Web App fürs iPhone. Kein Build-Schritt, keine Server, alle Daten lokal (localStorage).

## Funktionen
- Tageskalorienziel: Mifflin-St Jeor (oder Katch-McArdle mit Körperfettanteil) x Aktivitätsfaktor, plus Defizit/Überschuss je Ziel
- Makros: Protein 1,6 bis 2,4 g/kg je Ziel, Fett mind. 0,8 g/kg bzw. 25 %, Rest Kohlenhydrate
- Frühstück, Mittag, Abend, Snacks (Standard 25/35/30/10 %, anpassbar), Wassertracking
- Barcode (EAN/UPC) und QR Scan (inkl. GS1 Digital Link) über die Kamera, Produktdaten von Open Food Facts
- Lebensmittelsuche, manuelle Eingabe, unbekannte Barcodes als eigene Produkte speichern
- KI Foto und Text Erkennung über das Modul in `ai/` (Anthropic API Schlüssel im Profil)
- Verlauf 7 Tage, Gewichtslog (aktualisiert das Ziel), Backup Export/Import, Hell/Dunkel/System

## Hosting
Kamera braucht HTTPS. Ordner auf einen statischen Host legen (Netlify Drop, GitHub Pages, Cloudflare Pages),
in Safari öffnen, Teilen > Zum Home-Bildschirm.

## Bibliotheken
- html5-qrcode 2.3.8 (Apache 2.0), `vendor/`
- Anthropic SDK (MIT), `ai/vendor/`
