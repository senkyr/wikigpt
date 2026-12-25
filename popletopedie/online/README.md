# Popletopedie online

<https://popletopedie.onrender.com> – stejná Popletopedie jako lokální aplikace, jen bez serveru: model běží
přímo v prohlížeči návštěvníka. Stránka je statická (Render), váhy leží na GitHub Pages, hotové články se
zapisují do databáze v Supabase.

## Jak to funguje

- **Stránka** je `../web/index.html`, společná s lokální aplikací. `sestav.mjs` k ní přidá `napojeni.js`
  a větu o ukládání do patičky. Co se změní tam, změní se při dalším nasazení i tady.
- **Dva modely na výběr** (od 23. 12. 2026): přepínač nad článkem nabízí *československý* `wikigpt-c4` (100M,
  výchozí; do 25. 12. to byl `wikigpt-c3`, 86M) a *český* `wikigpt-c2` (69M). Seznam je `MODELS` v `napojeni.js`, popis modelu se ukáže v patičce.
  Lokální aplikace má jeden model a přepínač neukazuje. Volba se pamatuje v `localStorage`.
  Československý model má vlastní hotové začátky: devět, česko-slovenské dvojice („Karel IV. byl“ / „Mária Terézia
  bola“, „Knedlík je“ / „Bryndzové halušky sú“…), na šířku stránky přesně dva plné řádky. Slovenské začátky
  jsou vyzkoušené, že je c3 i c4 dopíší slovensky („Bratislavský hrad je“ dopisoval c3 česky, proto v seznamu není).
  Československý model při českém začátku občas píše slovensky (asi každý desátý článek, u dvojznačných začátků jako
  „Sopka je“ častěji); kdo chce jen češtinu, přepne na c2.
- **Model** počítá vlastní jádro `jadro.ts` (AssemblyScript → `jadro.wasm`, 13 kB, WASM SIMD) v jednom vlákně
  ve Web Workeru. Váhy jsou int8 se škálou na řádek, vstupy součinů 13bitové. Změřeno 14. 12. 2026 na PC
  s Ryzenem 5 1600 (v Node): 74–81 tokenů/s; článek v prohlížeči trvá 2,4–3 s. ONNX Runtime Web dal na témže
  stroji v jednom vlákně 3,4 tokenu/s, proto vlastní jádro. Na mobilu zatím neměřeno.
- **Kvalita:** c2: 1,898 bitu na znak na 12 oknech Bílé velryby po 256 tokenech, model ve float32 má 1,891
  a int8 v lokální aplikaci 1,989. c3 (23. 12., 2 okna po 512 tokenech z val sad, nat na token): Wikipedie
  3,218 proti 3,187 ve float32, slovenská Wikipedie 3,050 / 3,015, stenozáznamy 2,638 / 2,617 (ztráta 0,8–1,2 %;
  int8 v PyTorchi lokální aplikace ztrácí 3–5 %). V Node na reComputeru (Orin Nano, 1 vlákno) 29 tokenů/s.
  c4 (25. 12., prvních 1 000 tokenů testových sad): Wikipedie 3,226 proti 3,181 ve float32, slovenská Wikipedie
  2,477 / 2,458, stenozáznamy 2,285 / 2,258 (ztráta 0,7–1,4 %), na reComputeru 24 tokenů/s.
- **Stahování:** c4 100,8 MB, c2 69,6 MB, jednou, pak zůstanou v Cache API prohlížeče. Vybraný model se
  začne stahovat na pozadí hned po načtení stránky, druhý hned po přepnutí; průběh je vidět vedle přepínače.
  Kdo začne psát dřív, vidí v nápovědě jen zbytek stahování. S prohlížečem v režimu šetření dat
  (`navigator.connection.saveData`) se stahuje, až když člověk začne psát. Velikost a kontrolní součet se ověřují.
  Ve workeru (`stroj.js`) se modely stahují souběžně s psaním; v jádře je vždy jen ten, kterým se píše
  (přepnutí na už stažený model = načtení z cache, zlomek sekundy). Modely, které `MODELS` už nenabízí (c3 po
  přechodu na c4), worker při načtení stránky z cache smaže.
- **Pravidla článku** (losování, délka, konec věty) jsou v `model.js` přepsaná z `../popletopedie.py`.
  Při změně je uprav na obou místech.

## Nasazení

Render, statická stránka `popletopedie`, větev `main`:

| nastavení | hodnota |
|---|---|
| Build Command | `node popletopedie/online/sestav.mjs` |
| Publish Directory | `popletopedie/online/dist` |
| proměnná `SKIP_INSTALL_DEPS` | `true` (sestavení nepotřebuje balíčky Pythonu) |

Repo je připojené jako veřejná adresa, takže se po pushi **nenasazuje samo**: v Renderu Manual Deploy →
Deploy latest commit. Váhy nejsou na Renderu záměrně, zdarma je tam jen 5 GB přenosu měsíčně.

**Nový model:** `python prevod.py ../../models/<model> <složka>` (potřebuje `torch`, `tokenizers`, `numpy`),
oba výstupní soubory dát do větve `gh-pages` a model přidat do `MODELS` v `napojeni.js` (id = jméno souborů,
název na přepínači, velikost v MB, popis do patičky). Jádro umí jen RMSNorm + SwiGLU + RoPE bez biasů
(c1 až c4) a rozměry musí být násobky 8.

**Změna jádra:** `npm install && npm run jadro`, `jadro.wasm` se commituje. `npm install` pouštěj mimo OneDrive.

**Zkoušení na počítači:** `MODEL_BASE=http://127.0.0.1:8765/vahy/ node sestav.mjs` a pak jakýkoli statický
server nad `dist/` s modely ve `vahy/` (přes `file://` to nejde). Sestavení s `MODEL_BASE` do logu nezapisuje,
zkušební články tak v databázi nekončí.

## Log

Tabulka `clanky` v Supabase, založí ji `log.sql`: čas, začátek, dopsaný text, model (`wikigpt-c4`,
do 25. 12. `wikigpt-c3`, nebo `wikigpt-c2`), počet tokenů a sekund.
Nic o návštěvníkovi. Přerušený článek se neukládá. Klíč v `napojeni.js` je veřejný záměrně, smí jen vložit řádek.
Proti zaplnění je strop 5000 článků za 24 hodin. Čte se v administraci Supabase (Table Editor).

Supabase na bezplatném plánu projekt po týdnu bez provozu uspí. Články se pak píšou dál, jen se neukládají;
probudí se tlačítkem v administraci a data zůstanou.
