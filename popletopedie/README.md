# Popletopedie

Encyklopedie, kterou píše popletený stroj. Zní to věrohodně, ale je to celé vymyšlené.

Malá lokální aplikace pro Raspberry Pi s vlastní obrazovkou a klávesnicí. Člověk začne psát článek
přímo do stránky (třeba „Sopka je“ nebo „Karel IV. byl“) a v jednu chvíli se psaní ujme malý
jazykový model a článek dopíše. Smyslem je legrace: text zní věrohodně jako encyklopedie, ale je
to naprostý nesmysl. Text stroje má lehce tónovaný podklad, lidský začátek zůstává na čistém
papíře. **Ulož** otevře dialog „Uložit jako“ a uživatel si vybere, kam hotový článek uložit.
**Nový** vše vyčistí (i uprostřed psaní) a připraví nový článek.

Pod kapotou je jeden program v Pythonu, který načte model a obsluhuje stránku na adrese
`http://127.0.0.1:8080`. Prohlížeč přes celou obrazovku je jen rozhraní. Server přijímá spojení
jen z Pi samotného, ze sítě se k němu nikdo nedostane. Internet za běhu potřeba není, jen při
instalaci balíčků.

## Co je potřeba

- **Raspberry Pi 5** (stačí verze s 2 GB RAM, model si vezme asi 1 GB) s **64bitovým** Raspberry Pi OS
  **s desktopem** (Bookworm nebo novější), monitor a klávesnice. 32bitový systém nestačí,
  PyTorch pro něj neexistuje.
- Prohlížeč Chromium (na Raspberry Pi OS s desktopem je předinstalovaný), případně Firefox.
- Asi 1,5 GB místa na kartě nebo disku (balíčky 0,9 GB, model 277 MB, zip 260 MB).
- Aktivní chladič je vhodný: generování vytíží všechna jádra a Pi bez chlazení zpomalí.

Funguje stejně i na jiném 64bitovém Linuxu s desktopem (ARM64 nebo x86-64) a Pythonem 3.10+.

## Instalace

1. Stáhněte [`Popletopedie-c2.zip`](https://github.com/senkyr/wikigpt/releases/download/wikigpt-c2/Popletopedie-c2.zip)
   (257 MB, model je uvnitř) a rozbalte ho do domovské složky:

   ```bash
   unzip Popletopedie-c2.zip -d ~      # vznikne ~/Popletopedie
   ```

   Zip se dá přenést i na flashce. **Druhá možnost je git:** `git clone https://github.com/senkyr/wikigpt`
   a dál pracovat ve složce `wikigpt/popletopedie`. Váhy modelu pak stáhne `install.sh`.

   **Přechod ze starší verze:** rozbalte zip přes původní složku (`unzip -o Popletopedie-c2.zip -d ~`).
   `.venv` v ní zůstane a `./install.sh` není potřeba, starý soubor `model/weights.pt` můžete smazat.
   Pokud server běží jako služba, restartujte ho: `sudo systemctl restart popletopedie`.

2. Na Pi doinstalujte systémové balíčky (na Raspberry Pi OS s desktopem už většinou jsou):

   ```bash
   sudo apt update
   sudo apt install python3 python3-venv chromium-browser
   ```

   Na Raspberry Pi OS Trixie a novějších se balíček prohlížeče jmenuje jen `chromium`.

3. Spusťte instalaci (bez `sudo`):

   ```bash
   cd ~/Popletopedie
   ./install.sh
   ```

   Skript vytvoří ve složce virtuální prostředí `.venv` a nainstaluje do něj balíčky Pythonu:

   | balíček | k čemu | odkud |
   |---|---|---|
   | `torch` (verze pro CPU) | výpočet modelu | `https://download.pytorch.org/whl/cpu` |
   | `tokenizers` | rozdělení textu na tokeny | pypi.org |
   | `numpy` | potřebuje ho PyTorch | pypi.org |

   PyTorch se instaluje z indexu jen pro CPU záměrně: z obyčejného pypi.org by se na ARM64
   stáhla několikagigabajtová verze s podporou grafických karet NVIDIA, kterou Pi nevyužije.
   Ručně by instalace vypadala takto:

   ```bash
   python3 -m venv .venv
   .venv/bin/pip install --index-url https://download.pytorch.org/whl/cpu torch
   .venv/bin/pip install -r requirements.txt
   ```

   Na konci skript model vyzkouší (vypíše krátkou ukázku a rychlost), přidá Popletopedii do
   nabídky aplikací (sekce Vzdělávání) a připraví soubory `popletopedie.desktop`
   a `popletopedie.service` s cestami k této složce.

## Spuštění

Z nabídky aplikací (Vzdělávání → Popletopedie), nebo z terminálu:

```bash
./aplikace.sh          # přes celou obrazovku
./aplikace.sh --okno   # v běžném okně (hodí se při ladění)
```

Spouštěč nastartuje server, počká, až načte model (na Pi pár sekund), a otevře stránku
v Chromiu v kiosk režimu: přes celou obrazovku, bez lišt a adresního řádku. Aplikaci zavřete
klávesami **Ctrl+W** nebo **Alt+F4**. Server se s ní ukončí sám.

### Spuštění po zapnutí Pi

Aby se Popletopedie otevřela sama po přihlášení na desktop:

```bash
mkdir -p ~/.config/autostart
cp popletopedie.desktop ~/.config/autostart/
```

Vypnutí: `rm ~/.config/autostart/popletopedie.desktop`. Spolu s automatickým přihlášením
(`sudo raspi-config` → System Options → Boot / Auto Login → Desktop Autologin) se z Pi stane
jednoúčelový stroj: po zapnutí rovnou naběhne Popletopedie.

### Server jako služba (volitelně)

Jestli má server běžet trvale, nezávisle na okně (okno se pak otevírá o pár sekund rychleji,
protože model už je načtený):

```bash
sudo cp popletopedie.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now popletopedie
```

`aplikace.sh` běžící server pozná a nespouští druhý; při zavření okna ho nechá běžet.
Stav a výpis: `systemctl status popletopedie`, `journalctl -u popletopedie -f`.
Vypnutí: `sudo systemctl disable --now popletopedie`.

Když složku přesunete jinam, spusťte znovu `./install.sh` (opraví cesty ve spouštěči i ve službě)
a oba soubory zkopírujte znovu.

## Ovládání

Všechno jde klávesnicí:

| klávesa | akce |
|---|---|
| psaní | začátek článku přímo do stránky (kurzor tam je hned po spuštění) |
| **Enter** | stroj převezme hned |
| **Ctrl+S** | Ulož: dialog „Uložit jako“ (složka a jméno souboru; Enter potvrdí, Esc zruší) |
| **Esc** | Nový: zastaví stroj, vyčistí stránku, dá se psát znovu (funguje, jakmile stroj začne psát) |

Kdy se psaní ujme stroj, určuje přepínač **Odpověď**:

- **po pauze** (výchozí): stroj převezme, když člověk na 3 sekundy přestane psát a napsal aspoň
  dvě slova. Odpočet ukazuje tenký proužek na spodním okraji stránky. Enter převezme hned.
- **po Enteru**: stroj převezme jen po stisku Enter.

Pod přepínačem je pět tlačítek s hotovými začátky („Karel IV. byl…“, „Sopka je…“ a další). Ukazují,
co se od člověka čeká a v jakém stylu aplikace píše. Po stisku se začátek doplní a stroj hned
píše, bez čekání a bez možnosti do začátku zasáhnout. Začátky jsou v `PRESETS` na začátku skriptu
ve `web/index.html`.

Světlý nebo tmavý režim se při prvním spuštění řídí nastavením systému, pak si aplikace pamatuje
poslední volbu. Stejně tak si pamatuje režim převzetí.

Jakmile stroj převezme, psát už nejde, dokud se článek klávesou Esc nezahodí a nezačne nový.

Tlačítka **Nový** a **Ulož** jsou v liště nad článkem vlevo. Lišta zůstává nahoře i u dlouhého
článku, a když stroj píše pod spodní okraj obrazovky, stránka se za ním posouvá. Nový se zpřístupní,
jakmile stroj začne psát, Ulož až po dopsání. Vedle tlačítek je nápověda, co jde udělat dál
(„Hotovo. Ctrl+S = uložit, Esc = nový článek“).

**Jak dlouhý začátek psát:** stačí dvě tři slova, nejlépe nedokončená věta končící slovesem
(„Karel IV. byl“, „Sopka je“): model se chytí formy encyklopedického článku a obsah si vymyslí.
Delší začátek ho svazuje víc a text pak méně překvapí. Měření na testovacích článcích
Wikipedie ukázalo, že začátek ovlivňuje hlavně první větu či dvě pokračování; dál se model řídí
už hlavně tím, co sám napsal. Začátek může mít nejvýš 500 znaků, i s článkem se pak vejde celý
do kontextu modelu (1024 tokenů).

Článek se ukládá jako textový soubor. Jméno je předvyplněné podle začátku článku, například
`popletopedie-sopka-je.txt`, a dá se v dialogu přepsat. Na konec souboru se připíše poznámka,
že text vymyslel jazykový model. Chromium otevírá dialog přímo ze stránky (File System Access API).
Ve Firefoxu jde o obyčejné stažení souboru a `aplikace.sh` profilu prohlížeče nastaví, aby se
pokaždé zeptal, kam soubor uložit.

## Jak to funguje

- Délka článku: krátké texty k experimentování, ne ke studiu. Nejvýš 3 odstavce: začátek čtvrtého
  článek ukončí. Model ho smí ukončit sám (prázdným řádkem, tak končí články v trénovacích textech)
  až po 60 tokenech, tedy asi 35 slovech; nový odstavec nejdřív po 20 tokenech. Po 150 tokenech
  (asi 90 slov) už jen dopíše rozepsanou větu a skončí. Když ji nedopíše ani do dalších 50 tokenů,
  stránka neukončenou větu usekne. Článek tak vždy končí celou větou, obvykle má 250–750 znaků.
  Hodnoty jsou v konstantách `MIN_TOKENS`, `MAX_TOKENS`, `GRACE_TOKENS` a `MAX_PARAGRAPHS` na začátku
  `popletopedie.py`.
- Konec věty: tečka, otazník, vykřičník nebo trojtečka, za nimi konec odstavce nebo velké písmeno.
  Tečka za zkratkou („sv. Václav“, „tzv.“, „např.“, „prof.“), za iniciálou („J. Novák“) nebo za
  římskou číslicí („Karel IV.“) konec věty není. Seznam zkratek je v `ABBREVIATIONS`
  v `popletopedie.py` a stejný ve `web/index.html`.
- Model nikdy nevybere speciální tokeny (`<UNK>` pro znaky mimo slovník a podobně), aby se na
  stránce neobjevily.
- **Model běží v int8.** Při načtení se lineární vrstvy kromě výstupní převedou na int8 (dynamická
  kvantizace PyTorche, škála po kanálech, na ARM backend qnnpack). Generování brzdí hlavně čtení vah
  z paměti a int8 váhy jsou 4× menší. Změřeno 11. a 13. 12. 2026 (PyTorch 2.15 pro CPU, 4 vlákna;
  c2 na Jetsonu vedle běžícího tréninku, bity na znak na vzorku 40 oken testu Wikipedie):

  | model, přesnost | Raspberry Pi 5 | Jetson Orin NX | bity na znak (Wikipedie) |
  |---|---|---|---|
  | **c2, int8 (výchozí)** | zatím neměřeno, odhad 15–20 tokenů/s | 23 tokenů/s | 1,201 (+5,5 %) |
  | c2, float32 | neměřeno | 6,2 tokenu/s | 1,139 |
  | c1, int8 (starší verze) | 29,6 tokenu/s | 34 tokenů/s | 1,304 (+4,1 %) |
  | c1, float32 | 7,2 tokenu/s | 14,6 tokenu/s | 1,252 |

  c2 je dvakrát větší než c1 a na Jetsonu asi o třetinu pomalejší, píše ale lépe i po kvantizaci.
  Článek by měl na Pi trvat asi 8–12 s a text se zobrazuje průběžně. Rychlost na daném stroji vypíše
  `./install.sh` na konci. Kdyby kvantizace na jiném PyTorchi selhala, model sám zůstane ve float32
  (a napíše to při startu).
- Volby serveru (`./start.sh --help`; `start.sh` spustí jen server, bez okna):

  | volba | význam |
  |---|---|
  | `--port 8000` | jiný port (pro `aplikace.sh` pak `POPLETOPEDIE_PORT=8000 ./aplikace.sh`) |
  | `--threads 4` | počet vláken CPU (výchozí: kolik zvolí PyTorch, na Pi 5 všechna 4 jádra) |
  | `--fp32` | model ve float32 místo int8 (asi 4× pomalejší, o 5 % přesnější) |
  | `--model <složka>` | jiný model (viz níže) |
  | `--host 0.0.0.0` | zpřístupnit i z místní sítě (výchozí `127.0.0.1` = jen tento stroj) |
- Nastavení losování (teplota 0,8, top-p 0,95, penalizace opakování 1,1) je v `SAMPLING`
  na začátku `popletopedie.py`, délka pauzy před převzetím (`PAUSE_MS`) a minimum slov
  (`MIN_WORDS`) na začátku skriptu ve `web/index.html`.

## Soubory

| soubor | obsah |
|---|---|
| `popletopedie.py` | lokální server (jen standardní knihovna Pythonu): generování hesel |
| `minigpt.py` | model: architektura Transformeru, generování s KV cache, tokenizer |
| `web/index.html` | stránka (bez externích souborů, funguje offline) |
| `model/` | jen v zipu: váhy `model.safetensors` (277 MB), `config.json`, `tokenizer.json` a kontrolní součet; v repozitáři se bere `../models/wikigpt-c2` |
| `install.sh` | instalace |
| `aplikace.sh` | spuštění aplikace (server + okno prohlížeče) |
| `start.sh` | spuštění jen serveru |
| `popletopedie.desktop.in` | šablona spouštěče do nabídky a autostartu (`install.sh` z ní vyrobí `popletopedie.desktop`) |
| `popletopedie.service.in` | šablona služby systemd (`install.sh` z ní vyrobí `popletopedie.service`) |
| `web/ikona.svg` | ikona aplikace |
| `requirements.txt` | balíčky Pythonu |
| `../vystup.py` | úprava textu modelu 19. století (v zipu vedle `popletopedie.py`) |
| `sestav_zip.sh` | jen v repozitáři: sestaví zip pro release |

## Model

Model je **`wikigpt-c2`** z repozitáře [WikiGPT](https://github.com/senkyr/wikigpt) (13. 12. 2026). Je to
dekodérový Transformer s 69,2 milionu parametrů (12 vrstev × 640, RMSNorm, SwiGLU, RoPE, kontext 1024 tokenů),
natrénovaný od nuly na 1,3 miliardy tokenů z české Wikipedie (75 %) a Wikizdrojů (25 %). Na celém testu
Wikipedie dosahuje 1,127 bitu na znak (předchozí c1 1,237).

Píše gramaticky správnou češtinu a drží téma odstavce, ale fakta, jména, data a čísla si vymýšlí.
Odtud název.

`minigpt.py` obsahuje jen generování, bez tréninku. Proti `model.py` z kořene repozitáře má navíc pevnou
KV cache, kvantizaci int8 a zákaz některých tokenů při losování (speciální tokeny; konec článku před
minimální délkou).

**Výměna modelu:** `./start.sh --model <složka>`. Složka potřebuje `config.json`, `tokenizer.json`
a `model.safetensors` (float32). V repozitáři tak jde spustit i menší model c1: `./start.sh --model ../models/wikigpt-c1`
(váhy se při prvním spuštění stáhnou), nebo modely online verze: česko-slovenský c4 (`../models/wikigpt-c4`)
a *19. století* (`../models/wikigpt-wintage3`, i starší `wikigpt-wintage2`). Server pozná model podle `model.sha256` a stránce pošle jeho
popis do patičky a hotové začátky (`MODEL_EXTRAS` v `popletopedie.py`, stejné jako v online verzi). U modelu
19. století text navíc upraví jako online verze (`../vystup.py`, v zipu vedle): smaže zbytky digitalizace
(„Digitized by Google“) a rozepíše jednoznačné dobové zkratky. Modely c4 a wintage3 jsou větší a pomalejší
než c2: na Jetsonu Orin NX v int8 asi 8 tokenů/s proti 23, článek za 20 s; na Pi 5 neměřeno.

## Licence a zdroje

Kód je pod licencí MIT (soubor `LICENSE`). Model je pod licencí
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.cs), protože je natrénovaný na textech české
Wikipedie a Wikizdrojů; podrobnosti jsou v `LICENSE-MODEL.md`. Když aplikaci předáte dál, uveďte zdroj
a zachovejte licenci. Patička stránky zdroj uvádí.

## Řešení potíží

- **`./install.sh` hlásí nepodporovanou architekturu:** systém je 32bitový. Je potřeba 64bitový
  Raspberry Pi OS (`uname -m` musí vypsat `aarch64`).
- **Aplikace se neotevře:** spusťte `./aplikace.sh --okno` z terminálu a přečtěte si výpis.
  Samotný server vyzkoušíte příkazem `./start.sh` a pak `curl http://127.0.0.1:8080` v druhém terminálu.
- **`Address already in use`:** port 8080 už něco používá. Použijte jiný:
  `POPLETOPEDIE_PORT=8000 ./aplikace.sh` (u služby změňte port v `popletopedie.service`).
- **Po přihlášení se nic nespustí:** zkontrolujte, že `~/.config/autostart/popletopedie.desktop`
  existuje a že `Exec=` v něm ukazuje na skutečné umístění složky.
- **Psaní je pomalé:** zkontrolujte teplotu (`vcgencmd measure_temp`; nad 80 °C Pi zpomaluje)
  a jestli neběží něco dalšího náročného.
