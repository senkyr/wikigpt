# Licence modelů

Váhy, konfigurace a tokenizery (`models/` a soubory v Releases) jsou pod licencí
**Creative Commons Uveďte původ – Zachovejte licenci 4.0 Mezinárodní (CC BY-SA 4.0)**:
https://creativecommons.org/licenses/by-sa/4.0/deed.cs

Autor modelů: Jakub Šenkýř, 2026.

## Zdroje

- Váhy: natrénováno na textech české Wikipedie a českých Wikizdrojů (dumpy 1. 11. a 29. 11. 2026), CC BY-SA 4.0.
  Autory textů jsou přispěvatelé [Wikipedie](https://cs.wikipedia.org) a [Wikizdrojů](https://cs.wikisource.org);
  část textů Wikizdrojů jsou volná díla. Texty byly očištěny od značek, tabulek, seznamů a poznámek.
- Tokenizer (seznam 16 000 částí slov) byl sestaven z výběru těchto textů a také z textu knihy Herman Melville:
  Bílá velryba ve [vydání Městské knihovny v Praze](https://www.mlp.cz/katalog/titul/bila-velryba/4430883/).
  Kniha není součástí repozitáře a váhy modelu se na ní netrénovaly, slouží jen k měření.

Kód (`*.py`) má samostatnou licenci MIT, viz `LICENSE`.

Modely nejsou dílem nadace Wikimedia ani s ní nijak nesouvisí. Poskytují se bez záruky.
