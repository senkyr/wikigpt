// Stránka online verze: místo lokálního serveru píše model ve workeru (stroj.js), hotový článek jde do logu.
// Do stránky ho vkládá sestav.mjs; web/index.html pozná online verzi podle window.popletopedieOnline.

const MODEL_BASE = 'https://senkyr.github.io/wikigpt/';
// Modely na výběr, první je výchozí. Popis se ukáže v patičce stránky, presets = vlastní hotové začátky
// (jinak PRESETS ve web/index.html).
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
];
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
