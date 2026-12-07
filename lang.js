/* ==========================================================
   lang.js — découpage du texte, lemmatisation hors ligne,
   synthèse vocale native.
   ========================================================== */

export const LANGS = {
  fr: { name: 'Français',  bcp47: 'fr-FR' },
  ru: { name: 'Русский',   bcp47: 'ru-RU' },
  uk: { name: 'Українська', bcp47: 'uk-UA' },
};

// Uniquement l'accent aigu ou grave posé sur une lettre cyrillique.
// Surtout pas toute la plage U+0300–U+036F : après décomposition,
// й = и + brève et ї = і + tréma — les retirer transformait
// « большой » en « большои » (dictionnaire jamais trouvé, voix
// qui prononce mal), et effaçait aussi les accents du français.
const CYRILLIC_STRESS = /([\u0400-\u04FF])[\u0300\u0301]/g;

/**
 * Retire les accents toniques didactiques (за́мок → замок).
 * Indispensable avant tout envoi au moteur TTS et avant toute
 * recherche dans le dictionnaire : le texte les affiche, la
 * machine ne doit jamais les voir.
 */
export function stripStress(s) {
  return s.normalize('NFD').replace(CYRILLIC_STRESS, '$1').normalize('NFC');
}

/** Forme canonique pour la recherche : sans accent tonique, minuscule, ё→е. */
export function normalize(word, lang) {
  let w = stripStress(word).toLowerCase().replace(/[’ʼ`]/g, "'");
  if (lang === 'ru') w = w.replace(/ё/g, 'е');
  return w.replace(/\s+/g, ' ').trim();
}

const TOKEN_RE = /([\p{L}\p{M}][\p{L}\p{M}'’ʼ\u2011-]*)|([^\p{L}\p{M}]+)/gu;

/**
 * Découpe un texte brut en jetons : mots cliquables et séparateurs.
 * @returns {{t:string, w:boolean}[]}
 */
export function tokenize(text) {
  const out = [];
  for (const m of text.matchAll(TOKEN_RE)) {
    if (m[1] !== undefined) out.push({ t: m[1], w: true });
    else out.push({ t: m[2], w: false });
  }
  return out;
}

/** Découpe en paragraphes puis en jetons. */
export function tokenizeParagraphs(text) {
  return text.split(/\n{1,}/).filter(p => p.trim()).map(tokenize);
}

/**
 * Clé canonique d'une expression : uniquement les mots, normalisés,
 * séparés par une espace simple. La ponctuation et les sauts de ligne
 * disparaissent, pour que « читаю книгу, » et « читаю книгу » soient
 * une seule et même entrée. Fonctionne aussi sur un mot isolé, où
 * elle renvoie exactement le même résultat que normalize().
 */
export function normalizePhrase(text, lang) {
  return tokenize(text).filter(t => t.w).map(t => normalize(t.t, lang)).join(' ');
}

const SENT_END = /[.!?…。！？]+["»”')\]]*\s+/g;

/** Retrouve la phrase complète contenant l'index `pos` du texte brut. */
export function sentenceAt(text, pos) {
  let start = 0;
  for (const m of text.matchAll(SENT_END)) {
    const end = m.index + m[0].length;
    if (end > pos) return text.slice(start, m.index + m[0].trimEnd().length).trim();
    start = end;
  }
  return text.slice(start).trim();
}

/* ---------------- Dictionnaire hors ligne ---------------- */
/*
   Format attendu de /data/dict-<lang>.json :
   {
     "lang": "ru",
     "source": "...",
     "lemmas": { "собака": { "t": "chien", "g": "n. f." } },
     "forms":  { "собакою": "собака", "собаки": "собака" }
   }
   `forms` est la table forme fléchie → lemme. C'est elle qui
   pèse : plafonner aux lemmes les plus fréquents.
*/
const cache = new Map();

export async function loadDict(lang) {
  if (cache.has(lang)) return cache.get(lang);
  const p = fetch(`data/dict-${lang}.json`)
    .then(r => (r.ok ? r.json() : { lemmas: {}, forms: {} }))
    .catch(() => ({ lemmas: {}, forms: {} }));
  cache.set(lang, p);
  return p;
}

/**
 * Cherche un mot : forme fléchie → lemme → définition.
 * @returns {{lemma:string, display:string, translation:string|null, grammar:string|null, found:boolean}}
 */
export async function lookup(word, lang) {
  const key = normalize(word, lang);
  const dict = await loadDict(lang);
  const lemma = dict.forms?.[key] || (dict.lemmas?.[key] ? key : null);
  if (!lemma) return { lemma: key, display: key, translation: null, grammar: null, found: false };
  const entry = dict.lemmas?.[lemma] || {};
  return {
    lemma,
    display: entry.a || lemma,   // vedette avec accent tonique, pour l'affichage
    translation: entry.t || null,
    grammar: entry.g || null,
    found: !!entry.t,
  };
}

/* ---------------- Synthèse vocale ---------------- */

let voices = [];
function refreshVoices() { voices = speechSynthesis.getVoices() || []; }
if ('speechSynthesis' in window) {
  refreshVoices();
  speechSynthesis.onvoiceschanged = refreshVoices;
}

export function voiceAvailable(lang) {
  const tag = LANGS[lang]?.bcp47 || lang;
  return voices.some(v => v.lang.replace('_', '-').toLowerCase().startsWith(tag.slice(0, 2)));
}

// Jeton de lecture : un arrêt (ou une nouvelle lecture) l'invalide,
// pour qu'un « fin » tardif émis par cancel() ne soit pas pris pour
// la fin naturelle du texte.
let speakToken = 0;

/** Prononce un texte dans la langue cible, accents toniques retirés. */
export function speak(text, lang, rate = 0.85) {
  if (!('speechSynthesis' in window)) return false;
  speakToken++;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(stripStress(text));
  const tag = LANGS[lang]?.bcp47 || lang;
  u.lang = tag;
  u.rate = rate;
  const v = voices.find(v => v.lang.replace('_', '-').toLowerCase() === tag.toLowerCase())
         || voices.find(v => v.lang.toLowerCase().startsWith(lang));
  if (v) u.voice = v;
  speechSynthesis.speak(u);
  return true;
}

/**
 * Lit un texte entier, phrase par phrase. Une seule énorme
 * utterance se coupe en route sur certains moteurs : la file de
 * phrases est plus fiable et se laisse interrompre proprement.
 * `onDone` est appelé à la fin naturelle de la lecture, pas à l'arrêt.
 */
export function speakText(text, lang, rate = 0.85, onDone) {
  if (!('speechSynthesis' in window)) return false;
  speechSynthesis.cancel();
  const mine = ++speakToken;
  const sentences = stripStress(text)
    .split(/(?<=[.!?…»])\s+|\n+/)
    .map(s => s.trim())
    .filter(s => /[\p{L}]/u.test(s));
  if (!sentences.length) return false;
  const tag = LANGS[lang]?.bcp47 || lang;
  const v = voices.find(v => v.lang.replace('_', '-').toLowerCase() === tag.toLowerCase())
         || voices.find(v => v.lang.toLowerCase().startsWith(lang));
  sentences.forEach((s, i) => {
    const u = new SpeechSynthesisUtterance(s);
    u.lang = tag;
    u.rate = rate;
    if (v) u.voice = v;
    if (i === sentences.length - 1 && onDone) u.onend = () => { if (mine === speakToken) onDone(); };
    speechSynthesis.speak(u);
  });
  return true;
}

export function stopSpeaking() {
  speakToken++;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}

/* ---------------- Comparaison de prononciation ---------------- */

function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

/** 1 = identique, 0 = rien en commun. */
export function similarity(a, b) {
  if (!a.length && !b.length) return 1;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
}
