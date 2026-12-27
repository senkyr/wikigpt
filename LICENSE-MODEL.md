# Licence modelů

Váhy, konfigurace a tokenizery (`models/` a soubory v Releases) jsou pod licencí
**Creative Commons Uveďte původ – Zachovejte licenci 4.0 Mezinárodní (CC BY-SA 4.0)**:
https://creativecommons.org/licenses/by-sa/4.0/deed.cs

Autor modelů: Jakub Šenkýř, 2026.

## Zdroje

- Váhy: natrénováno na textech české Wikipedie a českých Wikizdrojů (dumpy 1. 11. a 29. 11. 2026), CC BY-SA 4.0.
  Autory textů jsou přispěvatelé [Wikipedie](https://cs.wikipedia.org) a [Wikizdrojů](https://cs.wikisource.org);
  část textů Wikizdrojů jsou volná díla. Texty byly očištěny od značek, tabulek, seznamů a poznámek.
- Modely `wikigpt-c3` a `wikigpt-c4` se navíc učily na textech slovenské Wikipedie (dump 1. 11. 2026, CC BY-SA 4.0, autory jsou
  přispěvatelé [slovenské Wikipedie](https://sk.wikipedia.org)) a na stenozáznamech schůzí Federálního shromáždění
  1969–1992 ze [Společné česko-slovenské digitální parlamentní knihovny](https://www.psp.cz/eknih/)
  (sněmovní publikace, úřední dílo podle § 3 autorského zákona).
- Model `wikigpt-wintage2` (Popletopedie „19. století“) je `wikigpt-c4` doučený na českých knihách z 19. století
  z datové sady [PleIAs/Czech-PD](https://huggingface.co/datasets/PleIAs/Czech-PD) (volná díla, text z OCR
  digitalizovaných tisků; vybrána díla psaná novějším pravopisem, očištěná od čísel stran, záhlaví a poznámek)
  a na heslech Ottova slovníku naučného a Vlastenského slovníku historického z českých Wikizdrojů (volná díla,
  zkratky v heslech rozepsány). Tokenizer je stejný jako u `wikigpt-c4`. Model `wikigpt-wintage3` je `wikigpt-wintage2`
  doučený na týchž datech, z knih Czech-PD navíc odstraněna razítka digitalizace a samotná čísla stran.
- Tokenizer modelů `wikigpt-c3` a `wikigpt-c4` (20 000 částí slov) byl sestaven z výběru textů české i slovenské Wikipedie,
  Wikizdrojů a stenozáznamů.
- Tokenizer modelů `wikigpt-c1` a `wikigpt-c2` (16 000 částí slov) byl sestaven z výběru těchto textů a také z textu knihy Herman Melville:
  Bílá velryba ve [vydání Městské knihovny v Praze](https://www.mlp.cz/katalog/titul/bila-velryba/4430883/).
  Kniha není součástí repozitáře a váhy modelu se na ní netrénovaly, slouží jen k měření.

Kód (`*.py`) má samostatnou licenci MIT, viz `LICENSE`.

Modely nejsou dílem nadace Wikimedia ani s ní nijak nesouvisí. Poskytují se bez záruky.
