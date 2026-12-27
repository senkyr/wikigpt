"""Popletopedie: uživatel napíše začátek článku, malý jazykový model ho dopíše.

    python popletopedie.py                     # http://127.0.0.1:8080, jen z tohoto počítače
    python popletopedie.py --port 8000

Lokální aplikace: stránka v prohlížeči na tomtéž stroji je jen rozhraní, server poslouchá jen na
127.0.0.1. Ukládání článku do souboru obstará prohlížeč (dialog Uložit jako), server do něj nemluví.
Server je jen ze standardní knihovny (http.server). Text se posílá prohlížeči po tokenech jako
NDJSON (jeden JSON objekt na řádek). Model obslouží jeden článek naráz; další požadavek počká,
až předchozí doběhne. Když prohlížeč spojení zavře (tlačítko Nový, zavřená stránka),
generování skončí.
"""

import argparse
import json
import re
import sys
import threading
import time
import unicodedata
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import torch

import minigpt

ROOT = Path(__file__).resolve().parent
sys.path.append(str(ROOT.parent))     # vystup.py: v zipu vedle, v repozitáři o složku výš
from vystup import uklid_vystup  # noqa: E402

PAGE = ROOT / 'web' / 'index.html'
MAX_PROMPT = 500          # znaků

# Nastavení generování (vyzkoušené v MiniGPT, Přednášející)
SAMPLING = {'temperature': 0.8, 'top_k': 0, 'top_p': 0.95, 'repetition_penalty': 1.1}
MIN_TOKENS = 60           # dřív model článek ukončit nesmí (≈ 35 slov)
MAX_TOKENS = 150          # pak už jen dopsat rozepsanou větu… (≈ 90 slov)
GRACE_TOKENS = 50         # …nejvýš o tolik tokenů; jinak stránka neukončenou větu usekne
NEWLINE_FIRST = 20        # nový odstavec nejdřív po tolika tokenech
MAX_PARAGRAPHS = 3        # začátek dalšího odstavce článek ukončí (krátký text pro experimenty, ne ke studiu)
# Konec věty: interpunkce, za ní nový odstavec nebo velké písmeno. Tečka za zkratkou („sv. Václav“),
# iniciálou („J. Novák“) nebo římskou číslicí („Karel IV.“) konec věty není. Stejný seznam je ve web/index.html.
ABBREVIATIONS = set('sv tzv např resp příp popř mj tj tzn str odd čp st stol roč kap obr tab vyd red nakl gen genmjr plk pplk mjr kpt npor por prof doc dr ing mgr mudr phdr judr rndr paeddr thdr bc arch ul nám vč cca př ml hl mil tis mld kč ks max min lat angl něm fr řec it šp rus maď pol slov kr'.split())
# Popis do patičky, hotové začátky a úprava textu podle modelu (jako MODELS v online/napojeni.js); jméno
# modelu je v model.sha256. Stránka má jinak popis c2 a začátky PRESETS z web/index.html, text beze změny.
MODEL_EXTRAS = {
    'wikigpt-c4': {
        'about': 'Články píše malý jazykový model (100 milionů parametrů) natrénovaný na textech české a slovenské '
                 'Wikipedie, Wikizdrojů (licence CC BY-SA 4.0) a stenozáznamů Federálního shromáždění. Češtinu '
                 'i slovenštinu ovládá a občas je smíchá, fakta, jména, data a čísla si ale vymýšlí.',
        'presets': ['Karel IV. byl', 'Mária Terézia bola', 'Knedlík je', 'Bryndzové halušky sú',
                    'Kočka domácí je', 'Medveď hnedý je', 'Pražský orloj je', 'Vysoké Tatry sú', 'Sopka je']},
    'wikigpt-wintage2': {
        'about': 'Články píše malý jazykový model (100 milionů parametrů), který se po Wikipedii doučil na českých '
                 'knihách z 19. století (volná díla z datové sady Czech-PD) a na heslech Ottova slovníku naučného '
                 'z Wikizdrojů. Píše dobovou češtinou („jest“, „kterýž“), zkratky rozepisuje jen jednoznačné. Fakta, '
                 'jména, data a čísla si vymýšlí a občas mu proklouzne chyba z digitalizace starých tisků.',
        'presets': ['Karel IV. byl', 'Kočka domácí jest', 'Velocipéd jest', 'Parní stroj jest',
                    'Pivo jest', 'Elektřina jest', 'Pražský orloj jest', 'Brambory jsou', 'Lékař jest'],
        'tidy': uklid_vystup},    # zbytky digitalizace pryč, jednoznačné dobové zkratky rozepsat
}
MODEL_EXTRAS['wikigpt-wintage3'] = MODEL_EXTRAS['wikigpt-wintage2']   # týž model, doučený na čistších datech
SENTENCE_TAIL = re.compile(r'(\S*?)([.!?…])[“")\]]?$')
SENTENCE_START = re.compile(r'^(\n|\s+[A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ„])')


def is_sentence_end(word, punct):
    """Je interpunkce `punct` za slovem `word` konec věty?"""
    if punct != '.':
        return True
    word = word.lstrip('(„"“[')
    return not (re.fullmatch(r'[IVXLCDM]+', word) or (len(word) == 1 and word.isalpha())
                or word.lower() in ABBREVIATIONS)


def ends_sentence(text):
    m = SENTENCE_TAIL.search(text)
    return bool(m) and is_sentence_end(m.group(1), m.group(2))


def normalize_prompt(text):
    """Začátek článku do typografie korpusu: NFC, jednoduché mezery, české uvozovky „…“,
    pomlčka – místo spojovníku mezi mezerami."""
    text = unicodedata.normalize('NFC', text)
    text = re.sub(r'\s+', ' ', text).strip()
    text = re.sub(r'(^|[\s(])"', r'\1„', text)
    return text.replace('"', '“').replace(' - ', ' – ')


class Writer:
    def __init__(self, model_dir, threads, int8=True):
        if threads:
            torch.set_num_threads(threads)
        model_dir = Path(model_dir) if model_dir else minigpt.default_model_dir()
        self.model, self.tokenizer, self.config = minigpt.load(model_dir, int8)
        self.lock = threading.Lock()
        self.params_M = round(self.model.n_params / 1e6, 1)
        sha = model_dir / 'model.sha256'
        self.name = sha.read_text().split()[1].removesuffix('.safetensors') if sha.exists() else model_dir.name
        self.extras = MODEL_EXTRAS.get(self.name, {})
        if self.name != 'wikigpt-c2' and 'about' not in self.extras:     # c1, c3…: aspoň správná velikost
            self.extras = {**self.extras, 'about': f'Články píše malý jazykový model {self.name} '
                           f'({self.model.n_params / 1e6:.0f} milionů parametrů). Fakta, jména, data a čísla si vymýšlí.'}

    def write(self, prompt):
        """Generátor událostí: {'prompt': …}, {'text': kus}…, nakonec {'done': True, 'end': …}.
        U modelu s úpravou textu (MODEL_EXTRAS tidy) má {'text'} i 'clean' = celý dosud upravený text.

        end = 'article' (model článek sám ukončil prázdným řádkem) | 'paragraphs' (začal by odstavec
        nad MAX_PARAGRAPHS) | 'sentence' (po MAX_TOKENS dopsal větu) | 'length' (větu nedopsal ani
        v GRACE_TOKENS; neukončený konec usekne stránka).
        Do MIN_TOKENS model nesmí napsat prázdný řádek (konec článku), do NEWLINE_FIRST ani nový odstavec."""
        prompt = normalize_prompt(prompt)
        ids = self.tokenizer.encode(prompt)
        yield {'prompt': prompt}
        special, newline = self.tokenizer.special_ids, self.tokenizer.newline_id
        text, end = '', 'length'

        def banned(n):
            if n < NEWLINE_FIRST or (n < MIN_TOKENS and text.endswith('\n')):
                return special + [newline]
            return special

        def pieces():
            nonlocal text, end, n
            for tok in minigpt.stream_tokens(self.model, ids, MAX_TOKENS + GRACE_TOKENS, banned=banned,
                                             **SAMPLING):
                piece = self.tokenizer.decode([tok])
                if text.endswith('\n') and piece == '\n':   # prázdný řádek = konec článku v korpusu
                    end = 'article'
                    return
                if piece == '\n' and text.count('\n') >= MAX_PARAGRAPHS - 1:
                    end = 'paragraphs'                         # další odstavec už nepíše
                    return
                if n >= MAX_TOKENS and ends_sentence(text) and SENTENCE_START.match(piece):
                    end = 'sentence'                           # věta před tímhle tokenem je celá
                    return
                n += 1
                text += piece
                yield piece

        with self.lock:
            t0, n = time.time(), 0
            raw = pieces()
            tidy = self.extras.get('tidy')
            try:
                # s úpravou jde ke každému kusu i celý upravený text (clean): úprava může změnit i to, co už
                # stránka ukázala („hejtm.“ → „hejtmanství“), proto ho stránka pokaždé překreslí celý
                for piece in raw:
                    yield {'text': piece, 'clean': tidy(text)} if tidy else {'text': piece}
            finally:
                raw.close()                # prohlížeč odešel → generování skončí a uvolní model
            dt = time.time() - t0
        yield {'done': True, 'end': end, 'tokens': n, 'seconds': round(dt, 1),
               'tok_s': round(n / dt, 1) if dt else 0}


def make_handler(writer):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            print(f'{self.address_string()} {fmt % args}', flush=True)

        def _send(self, code, body, ctype='text/plain; charset=utf-8'):
            data = body.encode('utf-8') if isinstance(body, str) else body
            self.send_response(code)
            self.send_header('Content-Type', ctype)
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            if self.path in ('/', '/index.html'):
                page = PAGE.read_text(encoding='utf-8')
                page_extras = {k: v for k, v in writer.extras.items() if k in ('about', 'presets')}
                if page_extras:     # popis a začátky modelu, stránka je vezme místo svých (c2)
                    data = json.dumps(page_extras, ensure_ascii=False)
                    page = page.replace('</head>', f'<script>window.popletopedieModel = {data};</script>\n</head>', 1)
                self._send(200, page, 'text/html; charset=utf-8')
            else:
                self._send(404, 'Nenalezeno')

        def _json_body(self):
            length = int(self.headers.get('Content-Length', 0))
            if length > 10_000:
                raise ValueError('příliš dlouhý požadavek')
            body = json.loads(self.rfile.read(length) or b'{}')
            if not isinstance(body, dict):
                raise ValueError('čekám objekt JSON')
            return body

        def do_POST(self):
            if self.path != '/api/napis':
                return self._send(404, 'Nenalezeno')
            try:
                prompt = str(self._json_body().get('prompt', ''))
            except (ValueError, TypeError):
                return self._send(400, 'Chybný požadavek')
            if not prompt.strip():
                return self._send(400, 'Napište začátek článku')
            if len(prompt) > MAX_PROMPT:
                return self._send(400, f'Začátek článku může mít nejvýš {MAX_PROMPT} znaků')
            self.send_response(200)
            self.send_header('Content-Type', 'application/x-ndjson; charset=utf-8')
            self.send_header('Cache-Control', 'no-cache')
            self.end_headers()
            events = writer.write(prompt)
            try:
                for event in events:
                    self.wfile.write((json.dumps(event, ensure_ascii=False) + '\n').encode('utf-8'))
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                events.close()            # prohlížeč odešel → generování skončí a uvolní model

    return Handler


def main():
    parser = argparse.ArgumentParser(description='Popletopedie — model dopíše začátek článku')
    parser.add_argument('--host', default='127.0.0.1',
                        help='adresa serveru (výchozí jen tento počítač; 0.0.0.0 = i z místní sítě)')
    parser.add_argument('--port', type=int, default=8080)
    parser.add_argument('--model', help='složka s modelem (výchozí model/, nebo ../models/wikigpt-c2)')
    parser.add_argument('--threads', type=int, default=0, help='vlákna CPU (0 = podle PyTorche)')
    parser.add_argument('--fp32', action='store_true',
                        help='model ve float32 (asi 4× pomalejší, o 5 %% přesnější; výchozí je int8)')
    args = parser.parse_args()
    t0 = time.time()
    writer = Writer(args.model, args.threads, not args.fp32)
    print(f'Popletopedie: model {writer.name}, {writer.params_M}M parametrů ({writer.model.precision}) načten za {time.time() - t0:.1f} s, '
          f'{torch.get_num_threads()} vlákna CPU, http://{args.host}:{args.port}', flush=True)
    ThreadingHTTPServer((args.host, args.port), make_handler(writer)).serve_forever()


if __name__ == '__main__':
    main()
