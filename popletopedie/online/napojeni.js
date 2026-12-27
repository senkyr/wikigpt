// Stránka online verze: místo lokálního serveru píše model ve workeru (stroj.js), hotový článek jde do logu.
// Do stránky ho vkládá sestav.mjs; web/index.html pozná online verzi podle window.popletopedieOnline.

const MODEL_BASE = 'https://senkyr.github.io/wikigpt/';
// Modely na výběr, první je výchozí. Popis se ukáže v patičce stránky, presets = vlastní hotové začátky
// (jinak PRESETS ve web/index.html), tidy = úprava dopsaného textu před zobrazením.
const MODELS = [
  { id: 'wikigpt-c4', name: 'československý', mb: 101,
    about: 'Články píše malý jazykový model (100 milionů parametrů) natrénovaný na textech české a slovenské Wikipedie, '
      + 'Wikizdrojů (licence CC BY-SA 4.0) a stenozáznamů Federálního shromáždění. Češtinu i slovenštinu ovládá '
      + 'a občas je smíchá, fakta, jména, data a čísla si ale vymýšlí.',
    // dvojice česky / slovensky, na šířku stránky přesně dva řádky (4 + 5); „Sopka je“ platí v obou jazycích
    presets: ['Karel IV. byl', 'Mária Terézia bola', 'Knedlík je', 'Bryndzové halušky sú',
              'Kočka domácí je', 'Medveď hnedý je', 'Pražský orloj je', 'Vysoké Tatry sú', 'Sopka je'] },
  { id: 'wikigpt-c2', name: 'český', mb: 70,
    about: 'Články píše malý jazykový model (69 milionů parametrů) natrénovaný na textech české Wikipedie '
      + 'a Wikizdrojů (licence CC BY-SA 4.0). Češtinu ovládá, fakta, jména, data a čísla si ale vymýšlí.' },
  { id: 'wikigpt-wintage3', name: '19. století', mb: 101,
    about: 'Články píše malý jazykový model (100 milionů parametrů), který se po Wikipedii doučil na českých knihách '
      + 'z 19. století (volná díla z datové sady Czech-PD) a na heslech Ottova slovníku naučného z Wikizdrojů. Píše '
      + 'dobovou češtinou („jest“, „kterýž“), zkratky rozepisuje jen jednoznačné. Fakta, jména, data a čísla si vymýšlí '
      + 'a občas mu proklouzne chyba z digitalizace starých tisků.',
    // dobová slova („jest“) model drží v dobovém jazyce; na šířku stránky dva plné řádky jako u c4
    presets: ['Karel IV. byl', 'Kočka domácí jest', 'Velocipéd jest', 'Parní stroj jest', 'Pivo jest',
              'Elektřina jest', 'Pražský orloj jest', 'Brambory jsou', 'Lékař jest'],
    tidy: text => rozepisZkratky(odstranDigitalizaci(text)) },
];
// Model 19. století občas opíše zbytky digitalizace knih Czech-PD: razítko „Digitized by Google“ (slovo Google
// často zkomolené OCR: Googk, Googlí, VjOOQIC, CjOOQlC…), preambuli Google Books, razítka knihoven, odkazy.
// Anglické citace k dobovému textu patří, mizí jen tyto vzory. Kopie odstran_digitalizaci() ze src/zkratky.py
// v repozitáři MiniGPT (tam jsou testy): měnit obě naráz.
const odstranDigitalizaci = (() => {
  const OOQ = String.raw`[VCLi][^\s\d]{0,3}OOQ(?: ?[IÍlL][CcÍ]|[^\s\d]{0,3})(?!\S)`;   // VjOOQIC, V:íOOQIC, LiOOQ IC
  const GOOGLE = String.raw`(?:${OOQ}|(?:G(?:[oO0](?:[oO0Q][A-Za-zíÍ£]{0,4})?|c|\()?` +       // Google, Googk, Gc
    String.raw`|[^\s\d]{0,3}[oO0]{2}[gGqQ][A-Za-zíÍ£]{0,3})(?![A-Za-zÀ-ž]))`;                 // /Google, Lioogle
  const ZKOMOLENE = String.raw`\S*[a-záčďéěíňóřšťúůýž][A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ]\S*(?: [A-ZÍ]{1,2}){0,2}(?!\S)`;  // VjUUV IC
  const SUM = [
    // „Digitized by Google“, i „Digiti zed“, „'igitized“, „Dy“; za „by“ Google, zkomolené slovo, nebo Internet Archive
    String.raw`(?:Digiti ?[a-z]{0,5}|[^\sd]igitiz[a-z]{0,3})(?: *[bBD]y(?:\s+the Internet(?: Archive)?(?: in \d{4})?` +
      String.raw`(?: with funding from(?:\s+.*(?:Universit|Librar|Foundation|College|Institut|Council|Societ|Fund).*)?)?` +
      String.raw`|\s*(?:${GOOGLE}|${ZKOMOLENE}))?)?`,
    String.raw`(?<!\S)${OOQ}`,
    String.raw`^[ \t]*${GOOGLE}[ \t]*$`,
    String.raw`(?:https?\s?:\s?//|www\.|archive\.org|books\.\s?google)(?:\S|(?<=\.) (?=[a-z]+[./]))*`,
    String.raw`^.*(?:Google Book|Google's|Google is proud|digital copy of a book|ublic domain|We also ask that you` +
      String.raw`|Usage guidelines|Keep it legal|Maintain attribution|non-commercial|automated quer|Internet Archive` +
      String.raw`|with funding from|University of .*Librar|UNIVERSITY OF|LIBRARY OF|UNIVERSITY LIBRAR|REMOVE CARDS` +
      String.raw`|SLIPS FROM|FOUNDATION GRANT|MICROFILMED|Deacidified|Presented to the|urchased from).*$`,
  ].map(vzor => new RegExp(vzor, 'gm'));
  // smazané místo se nejdřív označí; na kraji řádku zmizí beze stopy, uprostřed z něj zbude jedna mezera
  const UKLID = [[/^[ \t]*(?:\x00[ \t]*)+/gm, ''], [/(?:[ \t]*\x00)+[ \t]*$/gm, ''], [/(?:[ \t]*\x00)+[ \t]*/g, ' ']];
  return text => {
    for (const vzor of SUM) text = text.replace(vzor, '\x00');
    for (const [vzor, nahrada] of UKLID) text = text.replace(vzor, nahrada);
    return text;
  };
})();

// Model 19. století píše dobové zkratky („hejtm. a okr. Roudnice; 104 d., 723 ob. č.“). Rozepisují se jen ty,
// které mají jediný výklad a nemění se rodem; víceznačné („p.“ = pan i heslo, „č.“, „sv.“) zůstávají.
// Kopie rozepis_vystup() ze src/zkratky.py v repozitáři MiniGPT (tam jsou testy): měnit obě naráz.
const rozepisZkratky = (() => {
  const PRED = '(?<![A-Za-zÀ-ž0-9.])', ZA = '(?=[\\s,;:)]|$)', VELKA = 'A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ';
  const pocet = (cislo, jeden, dva, pet) => {
    const n = Number(cislo.replaceAll(' ', ''));
    return n === 1 ? jeden : n >= 2 && n <= 4 ? dva : pet;
  };
  const rok = (predlozka, r) => {
    if (predlozka?.toLowerCase() === 'za') return `${predlozka} ${r}. `;
    const slovo = { v: 'roce', ve: 'roce', po: 'roce', o: 'roce', 'před': 'rokem' }[predlozka?.toLowerCase()] ?? 'roku';
    return (predlozka ? predlozka + ' ' : '') + (r === 'r' ? slovo : slovo[0].toUpperCase() + slovo.slice(1)) + ' ';
  };
  const MESICE = { led: 'ledna', 'ún': 'února', 'bř': 'března', dub: 'dubna', 'květ': 'května', 'čer': 'června',
    'červ': 'června', 'čec': 'července', 'čerc': 'července', srp: 'srpna', 'zář': 'září', 'říj': 'října',
    list: 'listopadu', pros: 'prosince' };
  const PRAVIDLA = [   // [vzor, náhrada, končí-li výraz větu]; pořadí platí
    [`${PRED}t\\. j\\.${ZA}`, 'to jest', false],
    [`${PRED}na př\\.${ZA}`, 'na příklad', false],
    [`${PRED}a pod\\.${ZA}`, 'a podobně', true],
    [`${PRED}a p\\.(?=[,;:)]|\\s*$)`, 'a podobně', true],   // jen na konci výčtu: „a p. kaplan“ = pan
    [`${PRED}v\\. t\\.${ZA}`, 'viz tamtéž', true],
    [`${PRED}př\\. Kr\\.${ZA}`, 'před Kristem', true],
    [`${PRED}po Kr\\.${ZA}`, 'po Kristu', true],
    [`${PRED}kraj\\. m\\.${ZA}`, 'krajské město', false],
    [`${PRED}(\\d[\\d ]*) d\\.(?=,? \\d)`, m => `${m[1]} ${pocet(m[1], 'dům', 'domy', 'domů')}`, true],
    [`${PRED}(\\d[\\d ]*) (?:ob|obyv)\\. č\\.${ZA}`,
      m => `${m[1]} ${pocet(m[1], 'obyvatel český', 'obyvatelé čeští', 'obyvatel českých')}`, true],
    [`${PRED}(\\d[\\d ]*) (?:ob|obyv)\\.${ZA}`, m => `${m[1]} ${pocet(m[1], 'obyvatel', 'obyvatelé', 'obyvatel')}`, true],
    [`((?:český|čeští|českých),? )(\\d[\\d ]*) n\\.${ZA}`,
      m => pocet(m[2], 1, 1, 0) ? m[0] : `${m[1]}${m[2]} německých`, true],
    [`${PRED}(\\d)tř\\.${ZA}`, m => `${m[1]}třídní`, false],
    // „r. 1848“: pád podle předložky („v roce“, „před rokem“, „od roku“); „za r.“ zůstává
    [`${PRED}(?:([vV]e?|[pP]o|[oO]|[pP]řed|[zZ]a) )?([rR])\\. (?=1\\d\\d\\d(?![0-9]))`, m => rok(m[1], m[2]), false],
    [`(\\d\\. )(led|ún|bř|dub|květ|čer|červ|čec|čerc|srp|zář|říj|list|pros)\\.${ZA}`, m => m[1] + MESICE[m[2]], true],
    [`${PRED}(?:hejtm|hejt)\\.${ZA}`, 'hejtmanství', false],
    [`${PRED}okr\\.${ZA}`, 'okresu', false],
    [`${PRED}pš\\.${ZA}`, 'pošta', false],
    [`${PRED}far\\.${ZA}`, 'farní', false],
    [`${PRED}fil\\.${ZA}`, 'filiální', false],
    [`${PRED}šk\\.${ZA}`, 'škola', true],
    [`${PRED}obyv\\.${ZA}`, 'obyvatel', true],
    [`${PRED}stol\\.${ZA}`, 'století', true],
    [`${PRED}vyobr\\.${ZA}`, 'vyobrazení', true],
    [`${PRED}srv\\.${ZA}`, 'srovnej', false],
    [`${PRED}Srv\\.${ZA}`, 'Srovnej', false],
  ].map(([vzor, nahrada, konci]) => [new RegExp(vzor, 'g'), nahrada, konci]);
  const DALSI_VETA = new RegExp(`^\\s+[${VELKA}„]`);
  // Tečka zkratky na konci věty zůstane, když výraz větu běžně končí („v XV. století. Ves…“) nebo text
  // končí; před jménem („okr. Roudnice“) zmizí.
  return text => {
    for (const [vzor, nahrada, konci] of PRAVIDLA) {
      text = text.replace(vzor, (...a) => {
        const i = a.findIndex(x => typeof x === 'number'), m = a.slice(0, i);
        const slovo = typeof nahrada === 'function' ? nahrada(m) : nahrada;
        if (slovo === m[0] || !m[0].endsWith('.')) return slovo;
        const zbytek = a[i + 1].slice(a[i] + m[0].length);
        return !zbytek.trim() || (konci && DALSI_VETA.test(zbytek)) ? slovo + '.' : slovo;
      });
    }
    return text;
  };
})();

// Log v Supabase (log.sql). Klíč je veřejný záměrně: databáze s ním dovolí jen vložit řádek, číst ne.
const LOG_URL = 'https://pjxuwgqscvhnxeunugqg.supabase.co';
const LOG_KEY = 'sb_publishable_ZFtAhmiWECQ4usFSbR9_sg_n4D9dQIR';

window.popletopedieOnline = (() => {
  const worker = new Worker('stroj.js', { type: 'module' });
  const articles = new Map();          // id → funkce, která převezme zprávu workeru
  const listeners = new Set();         // kdo chce vědět o postupu stahování (stránka, čekající článek)
  for (const m of MODELS) Object.assign(m, { url: `${MODEL_BASE}${m.id}.json`, percent: null, done: false, error: null });
  const saved = MODELS.find(m => m.id === localStorage.getItem('popletopedie-model'));
  let current = saved ?? MODELS[0], lastId = 0, writtenBy = null;
  // modely, které stránka už nenabízí (c3 po přechodu na c4), zbytečně zabírají místo v cache
  worker.postMessage({ typ: 'uklid', ids: MODELS.map(m => m.id) });

  worker.onmessage = ({ data }) => {
    if (data.id !== undefined) { articles.get(data.id)?.(data); return; }
    const m = MODELS.find(m => m.url === data.url);
    if (!m) return;
    if (data.typ === 'postup') m.percent = data.podil;
    else if (data.typ === 'stazeno') { m.done = true; m.error = null; }
    else if (data.typ === 'chyba') { m.error = data.zprava; m.percent = null; }
    for (const f of listeners) f(m);
  };
  worker.onerror = e => {
    const data = { typ: 'chyba', zprava: e.message || 'tento prohlížeč model spustit neumí' };
    for (const take of articles.values()) take(data);
  };

  // Stáhnout na pozadí (už stažený se jen načte z cache). Po chybě se při dalším pokusu stahuje znovu.
  function fetchModel(m) {
    if (m.error) m.error = null;
    worker.postMessage({ typ: 'stahni', url: m.url });
  }

  function select(id) {
    const m = MODELS.find(m => m.id === id);
    if (!m || m === current) return;
    current = m;
    localStorage.setItem('popletopedie-model', id);
    fetchModel(m);
  }

  // Stejné události jako /api/napis. say() ukáže hlášku, dokud se model stahuje (undefined = hotovo).
  async function* write(prompt, signal, say) {
    const m = writtenBy = current, id = ++lastId, inbox = [];
    let wake = () => {}, started = false;
    const progress = changed => {
      if (changed !== m || started || signal.aborted) return;
      if (m.done) say();
      else if (m.percent !== null) say(`Stahuji model, jen poprvé (${m.mb} MB)… ${m.percent} %`);
    };
    listeners.add(progress);
    articles.set(id, data => { inbox.push(data); wake(); });
    try {
      fetchModel(m);
      progress(m);
      worker.postMessage({ typ: 'napis', id, url: m.url, prompt });
      for (;;) {
        while (!inbox.length) await Promise.race([new Promise(r => { wake = r; }), aborted(signal)]);
        const data = inbox.shift();
        if (data.typ === 'chyba') throw new Error(data.zprava);
        if (data.typ === 'konec') return;
        if (!started) { started = true; say(); }
        yield data.ev;
      }
    } finally {
      listeners.delete(progress);
      articles.delete(id);
      if (signal.aborted) worker.postMessage({ typ: 'stop', id });
    }
  }

  function aborted(signal) {
    return new Promise((_, reject) => {
      const stop = () => reject(new DOMException('přerušeno', 'AbortError'));
      if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
    });
  }

  // Log nesmí článek zdržet ani pokazit: chyba skončí jen v konzoli
  function log(article, done) {
    if (!LOG_URL) return;
    fetch(`${LOG_URL}/rest/v1/clanky`, {
      method: 'POST', keepalive: true,
      headers: { apikey: LOG_KEY, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ zacatek: article.prompt, text: article.text, model: writtenBy?.id,
                             tokenu: done?.tokens, sekund: done?.seconds }),
    }).then(r => { if (!r.ok) console.warn('Log:', r.status); }, e => console.warn('Log:', e.message));
  }

  // Vybraný model stahovat hned, ať člověk při psaní nečeká. Kdo si v prohlížeči zapnul šetření dat,
  // tomu se stáhne, až začne psát (nebo přepne model).
  if (navigator.connection?.saveData) addEventListener('input', () => fetchModel(current), { once: true });
  else fetchModel(current);

  return {
    write, log, select,
    get models() { return MODELS; },
    get model() { return current; },
    onProgress(f) { listeners.add(f); },
  };
})();
