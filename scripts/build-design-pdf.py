from pathlib import Path
import json
from fontTools.ttLib import TTFont as FontToolsFont
from fontTools.varLib.instancer import instantiateVariableFont
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor, Color, white
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Paragraph
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.utils import ImageReader
from PIL import Image

ROOT=Path(__file__).resolve().parent.parent
IMAGES=ROOT/'docs/measurements/product-colors'
OUT=ROOT/'output/pdf/wavemesh-design.pdf'
OUT.parent.mkdir(parents=True,exist_ok=True)
FONTS=ROOT/'tmp/pdfs/fonts'
FONTS.mkdir(parents=True,exist_ok=True)
# Reuse the product's own fonts. Only WOFF2 -> TTF conversion; no new font family.
for name,file,weight in [('Inter','inter-latin-wght-normal.woff2',400),('InterBold','inter-latin-wght-normal.woff2',600),('Space','space-grotesk-latin-600-normal.woff2',600)]:
 font=FontToolsFont(ROOT/'apps/web/src/fonts'/file)
 if 'fvar' in font: font=instantiateVariableFont(font,{'wght':weight},inplace=True)
 font.flavor=None
 target=FONTS/f'{name}.ttf'
 font.save(target)
 pdfmetrics.registerFont(TTFont(name,str(target)))
pdfmetrics.registerFontFamily('Inter',normal='Inter',bold='InterBold')
W,H=595.276,841.89
M=40
PAPER=HexColor('#fffdf8'); INK=HexColor('#182522'); MUTED=HexColor('#52645d'); TEAL=HexColor('#077366'); BRAND=HexColor('#1ea08f'); LINE=HexColor('#d5dfdb'); LIGHT=HexColor('#e8eeec')
c=canvas.Canvas(str(OUT),pagesize=(W,H),pageCompression=1)
c.setTitle('wavemesh - Produktfarben und Plattformen')
c.setAuthor('Moellenbeck-Digital')
c.setSubject('Bebilderte Übersicht der Produktpalette für macOS, iOS, iPadOS, Android, Windows und Linux; historische Aufnahmen vom 29.11.2026, Linux-Ergänzung vom 30.11.2026')
pages=13
styles={
 'body':ParagraphStyle('body',fontName='Inter',fontSize=10.2,leading=15,textColor=INK,spaceAfter=0),
 'small':ParagraphStyle('small',fontName='Inter',fontSize=8.7,leading=12.5,textColor=MUTED),
 'note':ParagraphStyle('note',fontName='Inter',fontSize=9.3,leading=14,textColor=INK),
}

def para(text,x,top,width,style='body',maxh=None):
 p=Paragraph(text,styles[style]);_,height=p.wrap(width,1000)
 if maxh is not None:assert height<=maxh,(text,height,maxh)
 assert top-height>40,(text,top,height)
 p.drawOn(c,x,top-height)
 return top-height

def base(n,chapter,title,subtitle,date="29. NOVEMBER 2026"):
 c.setFillColor(PAPER);c.rect(0,0,W,H,fill=1,stroke=0)
 c.drawImage(str(ROOT/'design/wordmark.png'),M,H-47,width=100,height=23.333,mask='auto')
 c.setFillColor(MUTED);c.setFont('Inter',8);c.drawString(M+111,H-39,'Produktfarben')
 c.setFillColor(MUTED);c.setFont('Inter',8.5);c.drawRightString(W-M,H-39,date)
 c.setStrokeColor(LINE);c.line(M,H-53,W-M,H-53)
 c.setFillColor(TEAL);c.setFont('InterBold',9);c.drawString(M,H-80,chapter.upper())
 assert pdfmetrics.stringWidth(title,'Space',26)<=W-2*M,title
 c.setFillColor(INK);c.setFont('Space',26);c.drawString(M,H-116,title)
 para(subtitle,M,H-133,W-2*M,'body',65)
 c.setStrokeColor(LINE);c.line(M,39,W-M,39)
 c.setFillColor(MUTED);c.setFont('Inter',8);c.drawString(M,24,'Lokaler Teststand | Screenshots mit Beispieldaten')
 c.drawRightString(W-M,24,f'{n:02d} / {pages:02d}')
 c.bookmarkPage(f'page-{n}');c.addOutlineEntry(title,f'page-{n}',0,False)

def image(path,x,y,w,h):
 im=Image.open(path);iw,ih=im.size;factor=min(w/iw,h/ih);dw,dh=iw*factor,ih*factor
 c.drawImage(ImageReader(str(path)),x+(w-dw)/2,y+(h-dh)/2,width=dw,height=dh,mask='auto')

def ios(folder,label):
 for test in json.loads((IMAGES/folder/'manifest.json').read_text()):
  for a in test['attachments']:
   if a['suggestedHumanReadableName'].split('_')[0]==label:return IMAGES/folder/a['exportedFileName']
 raise ValueError((folder,label))

def screenshot_pair(n,chapter,title,subtitle,items):
 base(n,chapter,title,subtitle)
 width=(W-2*M-24)/2
 for i,(path,label,description) in enumerate(items):
  x=M+i*(width+24)
  c.setFillColor(LIGHT);c.roundRect(x,205,width,425,8,fill=1,stroke=0)
  image(path,x+8,213,width-16,409)
  c.setFont('InterBold',11);c.setFillColor(INK);c.drawString(x,185,label)
  para(description,x,171,width,'small',110)
 c.showPage()

# 1. Intro and permanent palette.
base(1,'Produktüberblick','Ein Produkt. Gemeinsame Farben.','Die neue Gestaltung nach Max’ Vorschlag: Anthrazit als ruhige Grundfläche, Türkis für Aktionen und Auswahl. Native Bedienmuster bleiben erhalten.')
para('Diese PDF zeigt die neue Oberfläche auf iPhone, iPad und Android sowie macOS als Referenz. Windows ist umgesetzt und gebaut; eine echte Windows-Aufnahme liegt noch nicht vor. Die Linux-Ergänzung vom 30.11.2026 steht auf den Seiten 12 und 13.',M,637,W-2*M,'body')
colors=[('Produkt-Türkis','#1ea08f','Marke und Auswahl'),('Anthrazit','#1c1d1f','Dunkler Arbeitsbereich'),('Oberfläche','#232429','Sidebar und Inhalte'),('Aktionstext','#65d8c6','Links auf dunklem Grund'),('Verbindung','#54d48a','Bekannter Verbindungsstatus'),('Hinweis','#ffc15a','Hinweise, z. B. Relay')]
for i,(label,hexval,desc) in enumerate(colors):
 col=i%2;row=i//2;x=M+col*268;y=535-row*77
 c.setFillColor(HexColor(hexval));c.roundRect(x,y,43,43,7,fill=1,stroke=0)
 c.setFillColor(INK);c.setFont('InterBold',10);c.drawString(x+55,y+29,label)
 c.setFillColor(MUTED);c.setFont('Inter',8.5);c.drawString(x+55,y+14,hexval);c.drawString(x+55,y,desc)
c.setFillColor(LIGHT);c.roundRect(M,215,W-2*M,113,8,fill=1,stroke=0)
para('<b>Dauerhaft hinterlegt</b><br/>Der Produktname lautet <b>wavemesh</b>: klein und zusammengeschrieben. Die Wortmarke setzt <b>wave auf hellen Flächen schwarz (#000000), auf dunklen weiß (#ffffff)</b>. <b>mesh bleibt türkis (#1ea08f)</b>. Beide Varianten sind transparent, ohne Kasten, Rahmen oder Schatten; die Schrift ist Space Grotesk.',M+16,309,W-2*M-32,'note',90)
para('<b>Leseschlüssel:</b> Native Mac-Vorschau, iOS-Simulatoren und Android-Emulator mit Beispieldaten. Die Wortmarke ist aktualisiert; unveränderte Funktionsansichten stammen aus dem vorigen Bildrundgang. Kein Nachweis einer echten mobilen VPN-Verbindung.',M,182,W-2*M,'small',80)
c.showPage()

# 2. Actual Mac reference, not a Windows stand-in.
base(2,'macOS / Referenz','Die Produktfarbe im Alltag','Die Mac-Oberfläche dient als Referenz für Flächen, Auswahl und Aktionen. Das Bild zeigt die isolierte Vorschau mit Beispieldaten.')
image(IMAGES/'transparent-macos/services.png',M,259,W-2*M,365)
para('<b>Orientierung</b><br/>Die türkise Seitenleiste markiert die aktive Aufgabe. Der Wave und sein Verbindungsstatus bleiben sichtbar.',M,228,244,'body',110)
para('<b>Aktionen</b><br/>„Öffnen“ verwendet die helle Türkis-Abstufung. Die Farben ergänzen Beschriftungen und ersetzen keine Statusangaben.',M+270,228,245,'body',110)
para('Die laufende Mac-Oberfläche wurde inzwischen ersetzt. Der VPN-Daemon blieb dabei unverändert aktiv. Das abgebildete Beispielszenario ist keine Aufnahme der produktiven Geräte.',M,114,W-2*M,'small',60)
c.showPage()

# 3. Same screen across appearance modes.
screenshot_pair(3,'iPhone / Erscheinungsbild','Hell und Dunkel gehören zusammen.','Derselbe Dienst in beiden Farbmodi. Die App folgt der Darstellung des Geräts.',[
 (ios('wordmark-iphone','service details'),'Hell: klare Informationen','Wave, Dienstname und Adresse stehen als benannte Informationen bereit. Öffnen und Teilen sind getrennte Aktionen.'),
 (ios('ios-dark','service details'),'Dunkel: Anthrazit und Türkis','Dunkle Flächen reduzieren die visuelle Unruhe. Helles Türkis hält Aktionen lesbar. Ein Hinweis grenzt Geräteverbindung und Anwendungsfunktion ab.')])

# 4. Devices / diagnostics.
screenshot_pair(4,'iPhone / Orientierung','Geräte und Diagnose','Zwei Aufgaben mit unterschiedlichen Fragen: Welche Geräte gehören dazu? Was meldet die Verbindung?',[
 (ios('ios-dark','devices'),'Geräte im gewählten Wave','Gerätenamen und Adressen helfen bei der Zuordnung. Verbindungsinformationen werden zusammen mit Text angezeigt.'),
 (ios('ios-dark','diagnostics'),'Diagnose statt Vermutung','Die Diagnose ordnet den Tunnelstatus ein und führt zum aktiven Verbindungstest. Eine erfolgreiche Geräteverbindung bestätigt keine Web-Anmeldung.')])

# 5. Adaptive transparent wordmarks.
screenshot_pair(5,'iPhone / Einstellungen','Die Wortmarke folgt der Fläche.','Kein weißer Kasten: Beide Varianten liegen transparent auf dem Hintergrund der App.',[
 (ios('transparent-iphone-light','wordmark settings'),'Hell: Schwarz und Türkis','wave ist schwarz, mesh bleibt Produkt-Türkis. Die Grafik fügt sich ohne Trägerfläche in die hellen Einstellungen ein.'),
 (ios('transparent-iphone-dark','wordmark settings'),'Dunkel: Weiß und Türkis','wave wechselt zu Weiß. Schrift, Größe und Türkis bleiben gleich. Die Auswahl folgt automatisch dem Erscheinungsbild der App.')])

# 6. iPad navigation.
base(6,'iPad / Breite Ansicht','Mehr Platz für Übersicht','Auf dem iPad wird die Navigation seitlich dargestellt. Liste und Detailbereich können nebeneinander stehen.')
image(ios('transparent-ipad','services'),M,155,W-2*M,480)
para('<b>Dieselbe Aufgabe, angepasste Anordnung.</b> Die ausgewählte Aufgabe bleibt türkis markiert. Suche und Wave-Auswahl stehen bei den Diensten; der rechte Bereich erklärt, dass noch ein Gerät oder Dienst auszuwählen ist.',M,130,W-2*M,'small',70)
c.showPage()

# 7. iPad details.
base(7,'iPad / Details','Kontext bleibt sichtbar','Die Detailansicht nutzt den zusätzlichen Platz, ohne die Aufgabenstruktur zu verändern.')
image(ios('transparent-ipad','service details'),M,155,W-2*M,480)
para('<b>Öffnen und Nachsehen sind getrennt.</b> Die Liste bleibt neben der Dienstinformation erhalten. Name, Adresse und Teilen-Aktion sind am selben Ort wie auf dem iPhone. Die Aufnahme stammt aus dem Simulator, nicht von einem echten VPN-Test.',M,130,W-2*M,'small',70)
c.showPage()

# 8. Android mode pair.
screenshot_pair(8,'Android / Erscheinungsbild','Die gleiche Marke in Material','Android nutzt dieselbe Palette, behält aber seine nativen Material-Bedienelemente.',[
 (IMAGES/'android-light/01-services.png','Hell: Dienste finden','Wave-Auswahl, Suche und Dienstaktionen sind klar getrennt. Die Aufnahme zeigt gespeicherte Beispieldaten bei ausgeschaltetem Tunnel.'),
 (IMAGES/'android-dark/01-services.png','Dunkel: Auswahl in Türkis','Die aktive Aufgabe wird in der unteren Navigation hervorgehoben. Anthrazit-Flächen und helle Aktionen entsprechen der gemeinsamen Farbpalette.')])

# 9. Android details / devices.
screenshot_pair(9,'Android / Dienste und Geräte','Informationen gezielt öffnen','Die App unterscheidet zwischen einer Dienstadresse und dem Gerät, das sie bereitstellt.',[
 (IMAGES/'android-dark/02-service-detail.png','Dienstdetails','Die Detailansicht bündelt die Dienstinformationen. Öffnen und das systemeigene Teilen sind eigene Aktionen.'),
 (IMAGES/'android-dark/03-devices.png','Geräteübersicht','Geräte sind eine eigene Aufgabe. Bei ausgeschaltetem Tunnel gelten gespeicherte Statuswerte nicht als aktuelle Erreichbarkeitsbestätigung.')])

# 10. Android operations.
screenshot_pair(10,'Android / Betrieb','Diagnose und Einstellungen','Die übrigen Aufgaben bleiben über dieselbe Navigation erreichbar.',[
 (IMAGES/'android-dark/04-diagnostics.png','Diagnose','Die Verbindungsübersicht führt zu Test und Protokoll. Ein aktiver TCP-Test ist eine eigene Prüfung; er bewertet keine Anmeldung innerhalb einer Anwendung.'),
 (IMAGES/'transparent-android-dark/06-wordmark-settings.png','Einstellungen','Gerätename, Waves und automatische Verbindung gehören zum Gerät. Die Farben gelten auch für Formulare und native Material-Container.')])

# 11. Windows explicit gap, handoff/check results.
base(11,'Windows / Stand und Abnahme','Gebaut. Sichtprüfung noch offen.','Die Produktpalette ist im Windows-Code integriert. Eine Aufnahme der tatsächlich laufenden Windows-App fehlt derzeit.')
c.setFillColor(LIGHT);c.roundRect(M,515,W-2*M,118,8,fill=1,stroke=0)
para('<b>Was umgesetzt ist</b><br/>Transparente weiß-türkise Wortmarke, Anthrazit-Flächen, türkise Aktionstitel und die gemeinsame Tray-Palette. Eingaben, Auswahlfelder und Checkboxen bleiben native Windows-Controls. Für den hohen Kontrastmodus ist die Verwendung von Systemfarben vorgesehen.',M+16,615,W-2*M-32,'body',95)
y=para('<b>Was bereitliegt</b><br/>UI-Vorschauen mit Beispieldaten für Windows AMD64 und ARM64 sowie vollständige Client-Pakete. Die aktualisierten Desktop-Pakete tragen den Build <b>0.18.1+wordmark.20261129.2</b>.',M,487,W-2*M,'body')
y=para('<b>Was auf Windows noch geprüft werden muss</b><br/>Start und Darstellung, Auswahl/Fokus per Tastatur, hohe Kontraste, DPI-Skalierung und Narrator. Erst danach lässt sich eine echte Windows-Aufnahme ergänzen.',M,y-24,W-2*M,'body')
y=para('<b>Bereits geprüft</b><br/>190 Desktop-Tests, gemeinsame Farb- und Ressourcenprüfung; iPhone in Hell/Dunkel, iPad und Android-Bedienabläufe. Die festgelegten Textpaare erreichen mindestens 4,5:1. Das ist keine vollständige Accessibility-Abnahme aller Systemcontrols.',M,y-24,W-2*M,'body')
para('<b>Grundlage dieser Übersicht</b><br/>Lokaler Stand vom 29.11.2026; Aufnahmen aus dem Produktfarben-Bildrundgang und dokumentierte Build-/Testergebnisse. Die Darstellung übernimmt Max’ Farbkonzept, nicht jeden Aufbau seines Entwurfs. Es wurden keine Apps in Stores veröffentlicht.',M,162,W-2*M,'small',95)
c.showPage()
# 12-13. Genuine Linux captures, explicitly documenting the current implementation gap.
base(12,'Linux / aktueller Stand','Geräte und Dienste im Tray','Die Aufnahme zeigt die laufende GTK-Tray-Karte im Docker-Test mit Beispieldaten. Sie ist keine Vorschau des neuen Verwaltungsfensters.','30. NOVEMBER 2026')
image(ROOT/'docs/design/linux/linux-de.png',M,335,W-2*M,295)
para('<b>Bedienung</b><br/>Ein Wave mit Verbindungsschalter. Dienste liegen unter ihrem Gerät und lassen sich aufklappen. Kopieren übernimmt den Gerätenamen in die Zwischenablage.',M,302,244,'body',125)
para('<b>Gestaltungsstand</b><br/>Die Linux-Karte verwendet noch die bisherige Palette. Das neue Verwaltungsfenster, die transparente Wortmarke und die Produktfarben sind auf Linux noch zu übertragen.',M+270,302,245,'body',125)
para('<b>Für Omarchy</b><br/>Die GTK-Aufnahme ist unter X11 entstanden. Fensterverhalten, Tray und Wayland-Layer-Shell müssen zusätzlich unter Omarchy/Hyprland geprüft werden.',M,140,W-2*M,'small',70)
c.showPage()

base(13,'Linux / englische Ansicht','Bedienung im Container geprüft','Dieselbe native Ansicht auf Englisch. Der Test läuft isoliert ohne Netzwerk, VPN-Daemon oder Zugangsdaten.','30. NOVEMBER 2026')
image(ROOT/'docs/design/linux/linux-en.png',M,335,W-2*M,295)
para('<b>Ergebnis</b><br/>178 Tests bestanden, 13 plattformspezifische Tests übersprungen. Dazu 9 native Bedienungsprüfungen: echte Mausklicks, URL-Weitergabe, Zwischenablage, Verbindungsschalter, 100 Latenzupdates und Escape.',M,302,W-2*M,'body',100)
para('<b>Testumgebung und Grenzen</b><br/>Linux ARM64, Debian Bookworm, Bun 1.4.2, GTK 4.8.3 und Xvfb/X11. Kein Nachweis für Linux AMD64, Omarchy/Hyprland, echte VPN-Verbindungen, eine Tray-Leiste oder Screenreader.',M,205,W-2*M,'body',80)
para('<b>Wiederholen</b><br/>Aus der Repository-Wurzel: <font face="InterBold">./test/e2e/docker-ui/run.sh</font><br/>Anleitung: test/e2e/docker-ui/README.md. PNG-Aufnahmen und Prüfergebnisse sind unter docs/design/linux abgelegt.',M,118,W-2*M,'small',70)
c.showPage()
c.save()
print(OUT)
print('bytes',OUT.stat().st_size)
