# ✂ Střih AI – návod

## Instalace
Stáhni z [Releases](https://github.com/antoninfeldek-bot/Strih-AI/releases/latest):
- **Mac M1/M2/M3/M4:** `Strih-AI-mac-arm64.dmg` · **starší Mac s Intelem:** `Strih-AI-mac-x64.dmg` → přetáhni do Aplikací. Poprvé: Nastavení systému → Soukromí a zabezpečení → **Přesto otevřít**.
- **Windows 10/11:** `Strih-AI-windows-x64-setup.exe` → „Systém Windows ochránil váš počítač“ → **Další informace → Přesto spustit**.

## Jak se s tím pracuje
1. **📂 Otevřít** (nebo přetáhni soubory do okna) – video i zvuk (MP4, MOV, MKV, MP3, WAV, M4A…). Můžeš vybrat **víc záběrů najednou**; když je projekt otevřený, další soubory se přidají. Záběry jsou vlevo v kartě **🎞 Záběry** – klik = přepnout, ✕ = odebrat.
2. Vpravo vyber **jazyk** a **přesnost** a klikni **▶ Přepsat** – když máš víc záběrů, je tam velké tlačítko **▶ Přepsat všechny záběry**, které je přepíše jeden po druhém (uvidíš „Záběr 2 / 5“). Běží to v počítači, bez internetu.
   - *Rychlý (base)* je v aplikaci. *Přesnější* a *Nejpřesnější* se stáhnou jednou (190–574 MB), pak fungují offline. Pro češtinu doporučuju **Nejpřesnější**.
   - Nech zapnuté **Zachytit vatu**, ať přepis zapíše i „ehm“ a „ééé“.
3. **Stříhej v textu:** označ slova myší a zmáčkni **Delete** (znovu = vrátit). Klik na slovo = přejde tam. **Dvojklik** = oprava textu (čas zůstane).
4. **Nástroje AI** vlevo: vystřihnout **vatu**, **opakovaná slova**, **zkrátit pauzy** (třeba delší než 0,8 s na 0,3 s), **oříznout ticho** na začátku a konci. **Nejistá slova** (podtržená) jsou místa, kde si přepis není jistý.
5. **Časová osa dole:** klik = přejít, **táhnutí** = vybrat úsek → **Vystřihnout úsek** (i když v něm nikdo nemluví).
6. **⬇ Export:** video MP4, zvuk, titulky SRT/VTT (k sestříhanému i původnímu videu), přepis, **EDL** pro Premiere a DaVinci.

Původní soubor se nikdy nemění. Projekt ulož přes **💾** (soubor .strih); rozpracovaná práce se navíc ukládá sama.

## ✨ AI střih
Vpravo nahoře přepni z **📝 Přepis** na **✨ AI střih**.

**1. Vyber AI model (jednou):**
- **Offline v počítači** – nic se neposílá na internet. Stáhni model jednou: *Doporučený (Qwen 2.5 7B, 4,7 GB)* nebo *Nejlepší čeština (Gemma 2 9B, 5,8 GB)* pro silnější počítač (16 GB RAM+). Na Macu s čipem M je rychlý, na starších počítačích to chvíli trvá. První spuštění načítá model do paměti (až minutu).
- **Claude (internet)** – nejpřesnější, hlavně na opravy češtiny. Potřebuješ API klíč z console.anthropic.com → API Keys. Platí se podle použití (oprava hodinového přepisu jsou řádově koruny). Klíč se uloží jen když zaškrtneš **Pamatovat klíč** (šifrovaně), jinak zmizí po zavření aplikace.

**2. Poznámky pro AI** (nepovinné): o čem video je, co vynechat, pro koho to je. AI se podle toho řídí.

**3. Úkoly:**
- **✍️ Opravit přepis** – AI projde přepis podle smyslu a opraví překlepy, jména, interpunkci. Uvidíš seznam návrhů (staré → nové), vybereš, které chceš, a dáš **Použít vybrané**. Časy slov zůstanou.
- **🧠 Pochopit obsah** – shrnutí, témata a nejsilnější momenty (klik = přehrát odsud).
- **🎬 Hrubý střih** – ze **všech záběrů** složí jeden střih: dá věci do logického pořadí, vybere nejlepší pokus, když něco říkáš víckrát, vyhodí vatu a odbočky.
- **📱 3 varianty shortformu** – nastav délku (15–90 s) a dostaneš 3 různé verze (jiný úhel), každá s hookem, názvem, popiskem a hashtagy.

**4. Editor střihu** (klik na střih v seznamu):
- **▶ Přehrát střih** – přehraje celý střih přes všechny záběry. U každého kusu ▶ přehrát, ↑ ↓ přesunout, ✕ smazat. Název přepíšeš nahoře.
- **Úprava videa:** formát (původní, **9:16** TikTok/Reels/Shorts, 1:1, 4:5) a **pozice ořezu**; **titulky do obrazu** (klasické, po slovech se zvýrazněním, velké shorts 1–3 slova); **přiblížení na střídačku** (punch-in); **jump cuts** (vyhodí pauzy uvnitř kusů); **hook nahoře** první 3 s.
- **⬇ Exportovat video** – MP4 se vším, co jsi nastavil (titulky jsou vypálené přímo do obrazu).

AI je pomocník, ne kouzelník: malý offline model se občas splete, tak si střih vždycky přehraj. Když vrátí nesmysl, zkus to znovu nebo přepni na Claude.

## Klávesy
Mezerník přehrát/pauza · Delete vystřihnout · Ctrl+Z / Ctrl+Shift+Z zpět/znovu · Ctrl+S uložit · Ctrl+F najít · ← → o 5 s · P přehrávat se střihy / bez
