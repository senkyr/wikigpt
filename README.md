# WikiGPT

Malé české jazykové modely trénované od nuly na české Wikipedii a Wikizdrojích, na jediném počítači Jetson Orin NX 16GB.
Je to výzkumný a výukový projekt: ukazuje, co se dá natrénovat doma za noc nebo za víkend.

*Small Czech language models trained from scratch on Czech Wikipedia and Wikisource, on a single Jetson Orin NX. Research and educational project; the models make up facts. Code MIT, weights CC BY-SA 4.0.*

> **Model si vymýšlí fakta.** Píše text, který zní jako encyklopedie, ale jména, data i události jsou většinou smyšlené,
> i když se týkají skutečných lidí a míst. Není to chatbot a nehodí se jako zdroj informací.

## Popletopedie

K čemu je model, který si všechno vymýšlí? Může psát popletenou encyklopedii. Napíšeš začátek článku, třeba „Knedlík je“,
a stroj ho sebejistě dopíše.

**Vyzkoušej ji v prohlížeči: <https://popletopedie.onrender.com>** (poprvé stáhne 86 MB, model pak běží přímo u tebe;
jak to funguje, popisuje [`popletopedie/online/`](popletopedie/online/)). Online píše výchozí *československý*
model `wikigpt-c3`, který umí i slovensky, ale česky začatý článek občas dopíše slovensky; přepínač nabízí
i čistě *český* `wikigpt-c2`.

![Popletopedie: článek, jehož začátek napsal člověk a zbytek model](popletopedie/ukazka.png)

Lokální aplikace běží celá na tvém počítači a za běhu nepotřebuje internet ani grafickou kartu. Je dělaná pro Raspberry Pi 5 s monitorem
a klávesnicí, funguje ale na každém 64bitovém Linuxu s desktopem. Stáhni
[`Popletopedie-c2.zip`](https://github.com/senkyr/wikigpt/releases/download/wikigpt-c2/Popletopedie-c2.zip) (257 MB i s modelem) a pak:

```bash
unzip Popletopedie-c2.zip && cd Popletopedie
./install.sh        # jednou: balíčky Pythonu a zkouška modelu
./aplikace.sh       # přes celou obrazovku, s --okno v běžném okně
```

Podrobný návod i zdrojový kód jsou ve složce [`popletopedie/`](popletopedie/).

## Spuštění modelu z příkazové řádky

```bash
pip install -r requirements.txt
python generate.py "Houby rostou"
python generate.py "Praha je" --tokens 300 --temperature 0.7 --top-p 0.9 --repetition-penalty 1.1
```

Váhy (277 MB) se při prvním spuštění stáhnou z [Releases](https://github.com/senkyr/wikigpt/releases) a ověří kontrolním součtem.
Grafická karta není potřeba. Menší a rychlejší model (134 MB) zvolíš přes `--model wikigpt-c1`. Model na text navazuje, začni proto větou nebo jejím začátkem, ne otázkou.

## Modely

| model | parametry | trénink | Wikipedie test | Bílá velryba test |
|---|---|---|---|---|
| **`wikigpt-c2`** | 69,2M | 1 300M tokenů, 41 h | **1,127** | **1,696** |
| `wikigpt-c1` | 33,4M | 700M tokenů, 12 h | 1,237 | 1,801 |
| `wikigpt-c3`* | 85,5M | 1 650M tokenů, 62 h | 1,130 | 1,727 |

\* Česko-slovenský model, zatím jen v Popletopedii online (int8). Učil se i na slovenské Wikipedii
(slovenská Wikipedie test 1,125 bitu na znak) a stenozáznamech Federálního shromáždění 1969–1992,
tokenizer má 20 000 částí slov. Na češtině je skoro stejně dobrý jako c2, na beletrii o 2 % horší.

Čísla jsou **bity na znak** (BPC), méně je lépe. Pro srovnání: komprese `xz` potřebuje na stejný text z Wikipedie 2,79.
Testovací články Wikipedie v tréninku nebyly. Bílá velryba také ne, měří, jak si model poradí s beletrií.

**Architektura:** dekodérový Transformer, c2 má 12 vrstev × 640 a 10 hlav, c1 8 vrstev × 512 a 8 hlav. Kontext 1024 tokenů, slovník 16 000 (BPE), RMSNorm, SwiGLU, RoPE, bez biasů.

**Data:** Wikipedie (asi 156 mil. slov, 75 % tréninku) a Wikizdroje (25 %).

## Ukázka

První pokus bez vybírání, oba modely se stejným nastavením (`--seed 4 --tokens 110 --top-p 0.9 --repetition-penalty 1.1`).

`wikigpt-c2`:

> **Houby rostou** v bambusové kůře, které se při poranění poškodí. Poté se ze strany na stranu, s postupem do výšky, přilepí na stěnu. Poškozený mízní systém se postupně uzavírá a přechází do prodlouženého žlutohnědého až oranžovohnědého retikulopodu. Zde se z něj vystřikuje hnědé vlákno. Při přechodu do horké vody se z něho vytryskají hořčíkové soli. Smrtelná dávka je 2 g/

`wikigpt-c1`:

> **Houby rostou**, obývá je až 200 druhů rostlin.
> Je to silně ohrožený druh, vyskytuje se v širokém pásmu mírného pásu s nejvyšším bodem na území Česka. Jedná se o původní druh jednoho z typů a dobře zdokumentovaných druhů, které jsou tak relativně vzácné. V roce 2007 došlo k dalším překvapivým objevům na lokalitě Nitry (1150 m n. m.) a dále na jih i jihozápadní Moravě, kde vznikly tři největší populace, především ve směru od východu na východ. Z genetické podob

## Omezení

- Fakta jsou smyšlená, text se může zacyklit nebo nečekaně přeskočit na jiné téma.
- Styl je skoro vždy encyklopedický, i když začátek zní jako pohádka.
- Model přebírá předsudky a chyby svých zdrojů a nemá žádné bezpečnostní filtry.

## Licence

- **Kód:** MIT (`LICENSE`)
- **Váhy, konfigurace a tokenizery:** CC BY-SA 4.0, zdroje v [`LICENSE-MODEL.md`](LICENSE-MODEL.md)

Kód vznikl ve spolupráci s jazykovým modelem Claude společnosti Anthropic.
