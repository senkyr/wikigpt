"""Úprava textu modelů wikigpt-wintage3 a wintage2 (19. století) před zobrazením, jako v Popletopedii online:
zbytky digitalizace knih pryč (odstran_digitalizaci), jednoznačné dobové zkratky rozepsat (rozepis_vystup).

Kopie části src/zkratky.py z repozitáře MiniGPT (tam jsou testy); JS kopie je v popletopedie/online/napojeni.js.
Měnit všechny tři naráz. Navíc tidy_stream() pro průběžný výpis (generate.py, lokální Popletopedie).
"""

import re

# ---------- Bezpečný rozepis výstupu modelu (WintagePedie online, 27. 12. 2026) ----------
# Ve vymyšleném textu nejde poznat heslo ani to, co „p.“ nebo „č.“ znamená („p. kaplan“ = pan, ne heslo
# Pražský), proto jen zkratky s jediným výkladem, které se netýkají rodu: žádné pravidlo hesla, žádné
# jednopísmenné zkratky bez čísla nebo ustálené dvojice, čísla s přízemní shodou (2 domy, 5 domů).
# Vzory jsou bez \b a \w (v JS nepoznají česká písmena) a beze změny jdou do napojeni.js (rozepisZkratky).
PISMENO = 'A-Za-zÀ-ž'
VELKA = 'A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ'
PRED = rf'(?<![{PISMENO}0-9.])'                    # zkratka začíná na hranici slova
ZA = rf'(?=[\s,;:)]|$)'                             # a končí jí slovo


def _pocet(cislo, jeden, dva_az_ctyri, pet):
    n = int(cislo.replace(' ', ''))
    return jeden if n == 1 else dva_az_ctyri if 2 <= n <= 4 else pet


def _rok(predlozka, r):
    if predlozka and predlozka.lower() == 'za':
        return f'{predlozka} {r}. '
    slovo = {'v': 'roce', 've': 'roce', 'po': 'roce', 'o': 'roce', 'před': 'rokem'}.get((predlozka or '').lower(), 'roku')
    return (f'{predlozka} ' if predlozka else '') + (slovo if r == 'r' else slovo.capitalize()) + ' '


VYSTUP = [  # (vzor, náhrada nebo funkce, končí-li výraz větu); pořadí platí
    (rf'{PRED}t\. j\.{ZA}', 'to jest', False),
    (rf'{PRED}na př\.{ZA}', 'na příklad', False),
    (rf'{PRED}a pod\.{ZA}', 'a podobně', True),
    (rf'{PRED}a p\.(?=[,;:)]|\s*$)', 'a podobně', True),       # jen na konci výčtu: „a p. Novák“, „a p. kaplan“ = pan
    (rf'{PRED}v\. t\.{ZA}', 'viz tamtéž', True),
    (rf'{PRED}př\. Kr\.{ZA}', 'před Kristem', True),
    (rf'{PRED}po Kr\.{ZA}', 'po Kristu', True),
    (rf'{PRED}kraj\. m\.{ZA}', 'krajské město', False),
    # údaje o obcích: „104 d., 723 ob. č. (1890)“, „2tř. šk.“
    (rf'{PRED}(\d[\d ]*) d\.(?=,? \d)', lambda m: f"{m[1]} {_pocet(m[1], 'dům', 'domy', 'domů')}", True),
    (rf'{PRED}(\d[\d ]*) (?:ob|obyv)\. č\.{ZA}',
     lambda m: f"{m[1]} {_pocet(m[1], 'obyvatel český', 'obyvatelé čeští', 'obyvatel českých')}", True),
    (rf'{PRED}(\d[\d ]*) (?:ob|obyv)\.{ZA}', lambda m: f"{m[1]} {_pocet(m[1], 'obyvatel', 'obyvatelé', 'obyvatel')}", True),
    (rf'((?:český|čeští|českých),? )(\d[\d ]*) n\.{ZA}',
     lambda m: m[0] if _pocet(m[2], 1, 1, 0) else f'{m[1]}{m[2]} německých', True),
    (rf'{PRED}(\d)tř\.{ZA}', r'\1třídní', False),
    # „r. 1848“: pád podle předložky („v roce“, „před rokem“, „od roku“); „za r.“ zůstává
    (rf'{PRED}(?:([vV]e?|[pP]o|[oO]|[pP]řed|[zZ]a) )?([rR])\. (?=1\d\d\d(?![0-9]))', lambda m: _rok(m[1], m[2]), False),
    (rf'(\d\. )(led|ún|bř|dub|květ|čer|červ|čec|čerc|srp|zář|říj|list|pros)\.{ZA}',
     lambda m: m[1] + {'led': 'ledna', 'ún': 'února', 'bř': 'března', 'dub': 'dubna', 'květ': 'května',
                       'čer': 'června', 'červ': 'června', 'čec': 'července', 'čerc': 'července', 'srp': 'srpna',
                       'zář': 'září', 'říj': 'října', 'list': 'listopadu', 'pros': 'prosince'}[m[2]], True),
    # samostatná slova: rod ani pád je nemění
    (rf'{PRED}(?:hejtm|hejt)\.{ZA}', 'hejtmanství', False),
    (rf'{PRED}okr\.{ZA}', 'okresu', False),
    (rf'{PRED}pš\.{ZA}', 'pošta', False),
    (rf'{PRED}far\.{ZA}', 'farní', False),
    (rf'{PRED}fil\.{ZA}', 'filiální', False),
    (rf'{PRED}šk\.{ZA}', 'škola', True),
    (rf'{PRED}obyv\.{ZA}', 'obyvatel', True),
    (rf'{PRED}stol\.{ZA}', 'století', True),
    (rf'{PRED}vyobr\.{ZA}', 'vyobrazení', True),
    (rf'{PRED}srv\.{ZA}', 'srovnej', False),
    (rf'{PRED}Srv\.{ZA}', 'Srovnej', False),
]
VYSTUP_RE = [(re.compile(v), n, k) for v, n, k in VYSTUP]
DALSI_VETA = re.compile(rf'\s+[{VELKA}„]')


def rozepis_vystup(text):
    """Rozepíše v textu modelu jen jednoznačné zkratky (VYSTUP). Tečka zkratky na konci věty zůstane,
    když výraz větu běžně končí („v XV. století. Ves…“, „a podobně.“) nebo text končí; před jménem
    („okr. Roudnice“) zmizí."""
    for vzor, nahrada, konci in VYSTUP_RE:
        def nahrad(m):
            slovo = nahrada(m) if callable(nahrada) else m.expand(nahrada)
            if slovo == m[0] or not m[0].endswith('.'):
                return slovo
            zbytek = m.string[m.end():]
            return slovo + '.' if not zbytek.strip() or (konci and DALSI_VETA.match(zbytek)) else slovo
        text = vzor.sub(nahrad, text)
    return text


# Zbytky digitalizace v knihách Czech-PD, které model občas opíše: razítko „Digitized by Google“ (slovo Google
# často zkomolené OCR: Googk, Googlí, VjOOQIC, CjOOQlC…), preambule Google Books, razítka knihoven, odkazy.
# Anglické citace („Lectures on the Science of Language“) k dobovému textu patří, mizí jen tyto vzory.
OOQ = r'[VCLi][^\s\d]{0,3}OOQ(?: ?[IÍlL][CcÍ]|[^\s\d]{0,3})(?!\S)'          # VjOOQIC, V:íOOQIC, LiOOQ IC, iOOQ IC
GOOGLE = (rf'(?:{OOQ}|(?:G(?:[oO0](?:[oO0Q][A-Za-zíÍ£]{{0,4}})?|c|\()?'    # Google, Googk, Googlí, Goo, Gc
          r'|[^\s\d]{0,3}[oO0]{2}[gGqQ][A-Za-zíÍ£]{0,3})(?![A-Za-zÀ-ž]))')   # /Google, Lioogle, v.ooQle
ZKOMOLENE = r'\S*[a-záčďéěíňóřšťúůýž][A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ]\S*(?: [A-ZÍ]{1,2}){0,2}(?!\S)'   # VjUUV IC, CjOOgle
SUM = [
    # „Digitized by Google“, i „Digiti zed“, „'igitized“, „Dy“; za „by“ Google, zkomolené slovo, nebo Internet Archive
    r'(?:Digiti ?[a-z]{0,5}|[^\sd]igitiz[a-z]{0,3})(?: *[bBD]y(?:\s+the Internet(?: Archive)?(?: in \d{4})?'
    r'(?: with funding from(?:\s+.*(?:Universit|Librar|Foundation|College|Institut|Council|Societ|Fund).*)?)?'
    rf'|\s*(?:{GOOGLE}|{ZKOMOLENE}))?)?',
    rf'(?<!\S){OOQ}',
    rf'^[ \t]*{GOOGLE}[ \t]*$',
    r'(?:https?\s?:\s?//|www\.|archive\.org|books\.\s?google)(?:\S|(?<=\.) (?=[a-z]+[./]))*',   # i „http: //books. google. com/“
    r'^.*(?:Google Book|Google\'s|Google is proud|digital copy of a book|ublic domain|We also ask that you'
    r'|Usage guidelines|Keep it legal|Maintain attribution|non-commercial|automated quer|Internet Archive'
    r'|with funding from|University of .*Librar|UNIVERSITY OF|LIBRARY OF|UNIVERSITY LIBRAR|REMOVE CARDS'
    r'|SLIPS FROM|FOUNDATION GRANT|MICROFILMED|Deacidified|Presented to the|urchased from).*$',
]
SUM_RE = [re.compile(v, re.M) for v in SUM]
# Rychlé síto pro čištění dat (prepare_wintage): odstavec delší než 12 znaků bez žádného z těchto slov SUM nezmění
PODEZRELE = re.compile(r'igiti|OOQ|[oO0]{2}[gGqQ]|https?\s?:|www\.|archive\.org|books\.|Google|ublic domain'
                       r'|We also ask|Usage guidelines|Keep it legal|Maintain attribution|non-commercial|automated quer'
                       r'|Internet Archive|with funding|University of|UNIVERSITY|LIBRAR|REMOVE CARDS|SLIPS FROM'
                       r'|FOUNDATION|MICROFILMED|Deacidified|Presented to|urchased from')
ZNACKA = '\x00'
UKLID_SUMU = [(re.compile(r'^[ \t]*(?:\x00[ \t]*)+', re.M), ''),          # smazané na kraji řádku beze stopy
              (re.compile(r'(?:[ \t]*\x00)+[ \t]*$', re.M), ''),
              (re.compile(r'(?:[ \t]*\x00)+[ \t]*'), ' ')]                # uprostřed jedna mezera


def odstran_digitalizaci(text):
    """Smaže z textu modelu zbytky digitalizace (SUM). Řádek, na kterém nic jiného nebylo, zůstane prázdný
    (stránka ho nezobrazí); mezery kolem smazaného uprostřed řádku splynou v jednu."""
    for vzor in SUM_RE:
        text = vzor.sub(ZNACKA, text)
    for vzor, nahrada in UKLID_SUMU:
        text = vzor.sub(nahrada, text)
    return text


def uklid_vystup(text):
    """Úprava textu modelu 19. století před zobrazením: zbytky digitalizace pryč, jednoznačné zkratky rozepsat."""
    return rozepis_vystup(odstran_digitalizaci(text))


def tidy_stream(pieces, tidy):
    """Průběžně vrací upravený text. Úprava hledí nejvýš o řádek dopředu („Digitized by“ / „Google“)
    a tečka na konci věty závisí na tom, co následuje; proto vyjde text jen po předposlední konec řádku,
    za kterým už něco je, a zbytek až nakonec."""
    text, shown = '', ''
    for piece in pieces:
        text += piece
        clean = tidy(text)
        last = clean.rfind('\n')
        ready = clean.rfind('\n', 0, last) if last > 0 else -1
        if ready > len(shown) and clean[ready:].strip() and clean.startswith(shown):
            yield clean[len(shown):ready]
            shown = clean[:ready]
    yield tidy(text)[len(shown):]
