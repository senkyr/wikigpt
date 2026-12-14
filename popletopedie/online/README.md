# Popletopedie online

<https://popletopedie.onrender.com> – stejná Popletopedie jako lokální aplikace, jen bez serveru: model běží
přímo v prohlížeči návštěvníka. Stránka je statická (Render), váhy leží na GitHub Pages, hotové články se
zapisují do databáze v Supabase.

## Jak to funguje

- **Stránka** je `../web/index.html`, společná s lokální aplikací. `sestav.mjs` k ní přidá `napojeni.js`
  a větu o ukládání do patičky. Co se změní tam, změní se při dalším nasazení i tady.
- **Model** počítá vlastní jádro `jadro.ts` (AssemblyScript → `jadro.wasm`, 13 kB, WASM SIMD) v jednom vlákně
  ve Web Workeru. Váhy jsou int8 se škálou na řádek, vstupy součinů 13bitové. Změřeno 14. 12. 2026 na PC
  s Ryzenem 5 1600 (v Node): 74–81 tokenů/s; článek v prohlížeči trvá 2,4–3 s. ONNX Runtime Web dal na témže
  stroji v jednom vlákně 3,4 tokenu/s, proto vlastní jádro. Na mobilu zatím neměřeno.
- **Kvalita:** 1,898 bitu na znak na 12 oknech Bílé velryby po 256 tokenech, model ve float32 má 1,891
  a int8 v lokální aplikaci 1,989.
- **Stahování:** 69,6 MB jednou, pak zůstanou v Cache API prohlížeče. Začne, až když člověk píše nebo klikne na
  hotový začátek. Velikost a kontrolní součet se ověřují.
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
oba výstupní soubory dát do větve `gh-pages` a v `napojeni.js` změnit `MODEL_URL` a jméno modelu v logu.
Jádro umí jen RMSNorm + SwiGLU + RoPE bez biasů, tedy c1 i c2.

**Změna jádra:** `npm install && npm run jadro`, `jadro.wasm` se commituje. `npm install` pouštěj mimo OneDrive.

**Zkoušení na počítači:** `node sestav.mjs` a pak jakýkoli statický server nad `dist/` (přes `file://` to nejde).

## Log

Tabulka `clanky` v Supabase, založí ji `log.sql`: čas, začátek, dopsaný text, model, počet tokenů a sekund.
Nic o návštěvníkovi. Přerušený článek se neukládá. Klíč v `napojeni.js` je veřejný záměrně, smí jen vložit řádek.
Proti zaplnění je strop 5000 článků za 24 hodin. Čte se v administraci Supabase (Table Editor).

Supabase na bezplatném plánu projekt po týdnu bez provozu uspí. Články se pak píšou dál, jen se neukládají;
probudí se tlačítkem v administraci a data zůstanou.
