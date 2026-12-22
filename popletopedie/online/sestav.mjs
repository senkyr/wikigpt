// Sestaví statickou stránku do dist/: node sestav.mjs   (stačí Node, žádné balíčky)
// Stránka je ../web/index.html, stejná jako v lokální aplikaci; přidá se jen napojeni.js a jiná patička.
// Proměnná MODEL_BASE přebije adresu složky s modely (zkoušení s vlastními soubory, končí lomítkem);
// taková zkušební stránka do logu nezapisuje.

import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = p => fileURLToPath(new URL(p, import.meta.url));

function replace(text, from, to) {
  if (text.split(from).length !== 2) throw new Error(`Ve zdroji není právě jednou: ${from}`);
  return text.replace(from, () => to);
}

rmSync(here('dist'), { recursive: true, force: true });
mkdirSync(here('dist'));

let page = readFileSync(here('../web/index.html'), 'utf8').replaceAll('\r\n', '\n');
page = replace(page, '<script>\nconst $ =', '<script src="napojeni.js"></script>\n<script>\nconst $ =');
page = replace(page, '\n  </footer>', `
    <p>Model běží přímo ve vašem prohlížeči. Začátek, který napíšete, a dopsaný článek se ukládají do databáze
    autora, bez údajů o vás. Nepište sem proto osobní údaje.
    <a href="https://github.com/senkyr/wikigpt">Zdrojový kód a model</a></p>
  </footer>`);
page = replace(page, '</style>', '  footer p { margin: 8px 0 0; }\n  footer a { color: inherit; }\n</style>');
writeFileSync(here('dist/index.html'), page);

let online = readFileSync(here('napojeni.js'), 'utf8');
if (process.env.MODEL_BASE) {
  online = replace(online, "const MODEL_BASE = 'https://senkyr.github.io/wikigpt/'", `const MODEL_BASE = '${process.env.MODEL_BASE}'`);
  online = online.replace(/const LOG_URL = '.*?'/, "const LOG_URL = ''");
}
writeFileSync(here('dist/napojeni.js'), online);
for (const f of ['stroj.js', 'model.js', 'jadro.wasm']) copyFileSync(here(f), here(`dist/${f}`));
console.log('Hotovo: dist/');
