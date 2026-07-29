/* ==========================================================
   app.js — routeur et vues.
   ========================================================== */

import * as db from './db.js';
import * as io from './io.js';
import { LANGS, tokenize, normalize, sentenceAt, lookup, speak, voiceAvailable } from './lang.js';
import { schedule, newCard, preview, STATE } from './fsrs.js';

const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));

const state = { user: null, text: null, session: null, readerSize: 19 };

/* ---------------- Utilitaires ---------------- */

function toast(msg, ms = 2400) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, ms);
}

function relDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso), now = new Date();
  const days = Math.round((d - now) / 86400000);
  if (d <= now) return 'à réviser';
  if (days === 0) return "aujourd'hui";
  if (days === 1) return 'demain';
  if (days < 30) return `dans ${days} j`;
  if (days < 365) return `dans ${Math.round(days / 30)} mois`;
  return `dans ${(days / 365).toFixed(1)} ans`;
}

function dayKey(d = new Date()) { return d.toISOString().slice(0, 10); }

async function addXp(n) {
  const u = state.user;
  u.xp = (u.xp || 0) + n;
  const today = dayKey();
  if (u.lastActive !== today) {
    const y = dayKey(new Date(Date.now() - 86400000));
    u.streak = u.lastActive === y ? (u.streak || 0) + 1 : 1;
    u.lastActive = today;
  }
  await db.put('users', u);
  paintTopbar();
}

/* ---------------- Porte d'entrée ---------------- */

async function renderGate() {
  $('#shell').hidden = true;
  $('#gate').hidden = false;
  const users = await db.all('users');
  const box = $('#slots');
  box.innerHTML = users.length ? users.map(u => `
    <button class="slot" data-user="${esc(u.id)}">
      <span class="slot__top">
        <span class="slot__name">${esc(u.pseudo)}</span>
        <span class="slot__lvl">niv. ${level(u.xp || 0)}</span>
      </span>
      <span class="slot__bottom">
        <span class="pair">${LANGS[u.native]?.name} → ${LANGS[u.target]?.name}</span>
        <span><b>${u.streak || 0}</b> j de série</span>
        <span><b>${u.xp || 0}</b> xp</span>
      </span>
    </button>`).join('')
    : `<div class="slots__empty">Aucun profil pour l'instant.<br>Chaque profil garde ses textes, ses mots et sa progression, séparément.</div>`;
}

function level(xp) { return Math.max(1, Math.floor(Math.sqrt(xp / 50)) + 1); }

function renderNewProfile() {
  $('#gate').hidden = true;
  $('#shell').hidden = false;
  $('.topbar').hidden = true;
  $('.tabs').hidden = true;
  $('#view').innerHTML = `
    <h2 class="h">Nouveau profil</h2>
    <p class="sub">Tout reste sur cet appareil. Rien n'est envoyé nulle part.</p>
    <div class="stack">
      <label class="field">Nom ou pseudonyme
        <input type="text" id="np-pseudo" maxlength="24" placeholder="Ben" autocomplete="off">
      </label>
      <label class="field">Ma langue
        <select id="np-native">${Object.entries(LANGS).map(([k, v]) => `<option value="${k}"${k === 'fr' ? ' selected' : ''}>${v.name}</option>`).join('')}</select>
      </label>
      <label class="field">La langue que j'apprends
        <select id="np-target">${Object.entries(LANGS).map(([k, v]) => `<option value="${k}"${k === 'ru' ? ' selected' : ''}>${v.name}</option>`).join('')}</select>
      </label>
      <label class="field">Objectif quotidien
        <select id="np-goal">
          <option value="10">10 cartes — tranquille</option>
          <option value="25" selected>25 cartes — régulier</option>
          <option value="60">60 cartes — intensif</option>
        </select>
      </label>
    </div>
    <div class="row" style="margin-top:22px">
      <button class="btn btn--ghost" data-action="back-gate">Annuler</button>
      <button class="btn btn--primary" style="flex:1" data-action="create-profile">Créer le profil</button>
    </div>`;
}

async function createProfile() {
  const pseudo = $('#np-pseudo').value.trim();
  const native = $('#np-native').value;
  const target = $('#np-target').value;
  if (!pseudo) return toast('Donne un nom au profil.');
  if (native === target) return toast('Choisis deux langues différentes.');
  const user = {
    id: db.uid(), pseudo, native, target,
    dailyGoal: +$('#np-goal').value,
    xp: 0, streak: 0, lastActive: null,
    ttsRate: 0.85, targetRetention: 0.9,
    createdAt: new Date().toISOString(),
  };
  await db.put('users', user);
  await enter(user.id);
  if (!voiceAvailable(target)) {
    toast(`Voix ${LANGS[target].name} absente. Installe-la dans les réglages du téléphone pour l'audio hors ligne.`, 6000);
  }
}

/* ---------------- Entrée dans un profil ---------------- */

async function enter(userId) {
  state.user = await db.get('users', userId);
  await db.meta('currentUser', userId);
  $('#gate').hidden = true;
  $('#shell').hidden = false;
  $('.topbar').hidden = false;
  $('.tabs').hidden = false;
  paintTopbar();
  location.hash = '#/library';
  route();
}

function paintTopbar() {
  const u = state.user; if (!u) return;
  $('#tb-initial').textContent = u.pseudo.slice(0, 1).toUpperCase();
  $('#tb-pseudo').textContent = u.pseudo;
  $('#tb-pair').textContent = `${u.native} → ${u.target}`;
  $('#tb-streak').textContent = u.streak || 0;
  $('#tb-xp').textContent = u.xp || 0;
  refreshDueBadge();
}

async function dueCards() {
  const now = new Date().toISOString();
  const all = await db.byIndex('vocab', 'byUser', state.user.id);
  return all.filter(v => v.status === 'learning' && v.due <= now);
}

async function refreshDueBadge() {
  const n = (await dueCards()).length;
  const b = $('#tab-due');
  b.textContent = n; b.hidden = n === 0;
}

/* ---------------- Bibliothèque ---------------- */

async function viewLibrary() {
  const texts = (await db.byIndex('texts', 'byUser', state.user.id))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  $('#view').innerHTML = `
    <h2 class="h">Textes</h2>
    <p class="sub">Colle un article, un extrait de livre, un message. Chaque texte devient une source de mots.</p>
    <button class="btn btn--primary btn--wide" data-action="new-text">Ajouter un texte</button>
    <hr class="hr">
    ${texts.length ? texts.map(t => `
      <button class="card card--link" data-open-text="${esc(t.id)}">
        <div class="card__title">${esc(t.title)}</div>
        <div class="card__meta">
          <span>${t.wordCount} mots</span>
          <span>${new Date(t.createdAt).toLocaleDateString('fr-FR')}</span>
        </div>
      </button>`).join('')
      : `<div class="empty"><b>Rien à lire pour l'instant</b>Ajoute un premier texte pour commencer à collecter du vocabulaire.</div>`}`;
}

function viewNewText() {
  $('#view').innerHTML = `
    <h2 class="h">Ajouter un texte</h2>
    <p class="sub">En ${LANGS[state.user.target].name}.</p>
    <div class="stack">
      <label class="field">Titre
        <input type="text" id="nt-title" placeholder="Article, chapitre, dialogue…">
      </label>
      <label class="field">Texte
        <textarea id="nt-body" rows="12" placeholder="Colle le texte ici"></textarea>
      </label>
    </div>
    <div class="row" style="margin-top:18px">
      <button class="btn btn--ghost" data-action="cancel">Annuler</button>
      <button class="btn btn--primary" style="flex:1" data-action="save-text">Enregistrer</button>
    </div>`;
}

async function saveText() {
  const content = $('#nt-body').value.trim();
  if (!content) return toast('Le texte est vide.');
  const title = $('#nt-title').value.trim() || content.slice(0, 40).replace(/\s+\S*$/, '') + '…';
  const t = {
    id: db.uid(), userId: state.user.id, title, content,
    sourceType: 'paste',
    wordCount: (content.match(/[\p{L}\p{M}]+/gu) || []).length,
    createdAt: new Date().toISOString(),
  };
  await db.put('texts', t);
  location.hash = '#/read/' + t.id;
}

/* ---------------- Lecteur immersif ---------------- */

async function viewReader(id) {
  const t = await db.get('texts', id);
  if (!t) { location.hash = '#/library'; return; }
  state.text = t;

  const vocab = await db.byIndex('vocab', 'byUser', state.user.id);
  const byLemma = new Map(vocab.map(v => [v.lemma, v]));
  const lang = state.user.target;

  // Un seul flux de jetons : les décalages restent exacts sur le
  // texte brut, ce dont dépend l'extraction de la phrase source.
  // Les sauts de ligne sont rendus par white-space: pre-wrap.
  let offset = 0;
  const html = tokenize(t.content).map(tk => {
    const at = offset;
    offset += tk.t.length;
    if (!tk.w) return esc(tk.t);
    const known = byLemma.get(normalize(tk.t, lang));
    const cls = known ? (known.status === 'learning' ? 'w is-learning' : known.status === 'known' ? 'w is-known' : 'w') : 'w';
    return `<span class="${cls}" data-w="${esc(tk.t)}" data-at="${at}">${esc(tk.t)}</span>`;
  }).join('');

  $('#view').innerHTML = `
    <div class="reader__bar">
      <button class="btn btn--sm btn--ghost" data-action="back-library">‹</button>
      <span class="reader__title">${esc(t.title)}</span>
      <span class="reader__size">
        <button class="btn btn--sm btn--ghost" data-size="-1">A−</button>
        <button class="btn btn--sm btn--ghost" data-size="1">A+</button>
      </span>
    </div>
    <div class="reader__text" id="reader" style="font-size:${state.readerSize}px">${html}</div>`;
}

async function openWord(word, at) {
  const lang = state.user.target;
  const key = normalize(word, lang);
  const existing = (await db.byIndex('vocab', 'byUserLemma', [state.user.id, key]))[0];
  const dict = await lookup(word, lang);
  const sentence = state.text ? sentenceAt(state.text.content, +at) : '';

  const trad = existing?.translation || dict.translation;
  const gram = existing?.grammar || dict.grammar;

  $('#sheet-body').innerHTML = `
    <div class="row" style="align-items:flex-start;justify-content:space-between">
      <div>
        <div class="sheet__word">${esc(word)}</div>
        ${dict.lemma && dict.lemma !== key ? `<div class="sheet__lemma">forme de <b>${esc(dict.lemma)}</b></div>` : ''}
      </div>
      <button class="btn btn--sm btn--ghost" data-action="speak" data-text="${esc(word)}" aria-label="Écouter">♪</button>
    </div>
    ${trad ? `<div class="sheet__trad">${esc(trad)}</div>` : `<div class="sheet__trad" style="color:var(--muted)">Pas encore de traduction — ajoute-la toi-même.</div>`}
    ${gram ? `<div class="sheet__gram">${esc(gram)}</div>` : ''}
    ${!trad ? `<label class="field" style="margin-top:12px">Traduction
        <input type="text" id="sh-trad" placeholder="En ${LANGS[state.user.native].name}"></label>` : ''}
    ${sentence ? `<div class="sheet__ctx">${esc(sentence)}</div>` : ''}
    <div class="sheet__actions">
      ${existing && existing.status === 'learning'
        ? `<div class="card__meta">Déjà dans tes révisions · ${relDate(existing.due)}</div>`
        : `<button class="btn btn--primary" data-action="learn" data-word="${esc(word)}" data-lemma="${esc(dict.lemma || key)}">Apprendre ce mot</button>`}
      <button class="btn btn--ghost" data-action="know" data-word="${esc(word)}" data-lemma="${esc(dict.lemma || key)}">Je le connais déjà</button>
      <button class="btn btn--ghost" data-action="ignore" data-word="${esc(word)}" data-lemma="${esc(dict.lemma || key)}">Ignorer (nom propre)</button>
    </div>`;
  $('#sheet').hidden = false;
  $('#scrim').hidden = false;
  $('#sheet').dataset.at = at;
}

function closeSheet() { $('#sheet').hidden = true; $('#scrim').hidden = true; }

async function saveWord(word, lemma, status) {
  const lang = state.user.target;
  const key = normalize(lemma || word, lang);
  const existing = (await db.byIndex('vocab', 'byUserLemma', [state.user.id, key]))[0];
  const manual = $('#sh-trad')?.value.trim();
  const dict = await lookup(word, lang);
  const now = new Date();

  const row = existing ? { ...existing, status } : {
    id: db.uid(), userId: state.user.id, lang,
    form: word, lemma: key,
    translation: manual || dict.translation || '',
    grammar: dict.grammar || '',
    status, source: 'reader',
    createdAt: now.toISOString(),
    ...newCard(now),
  };
  if (existing && manual) row.translation = manual;
  await db.put('vocab', row);

  if (!existing && state.text) {
    const at = +$('#sheet').dataset.at || 0;
    await db.put('contexts', {
      id: db.uid(), vocabId: row.id, textId: state.text.id,
      sentence: sentenceAt(state.text.content, at),
    });
  }

  await addXp(status === 'learning' ? 5 : status === 'known' ? 10 : 0);
  closeSheet();
  toast(status === 'learning' ? 'Ajouté aux révisions' : status === 'known' ? 'Marqué comme connu' : 'Ignoré');
  if (location.hash.startsWith('#/read/')) viewReader(state.text.id);
}

/* ---------------- Révision ---------------- */

async function viewReview() {
  const cards = await dueCards();
  if (!cards.length) {
    const next = (await db.byIndex('vocab', 'byUser', state.user.id))
      .filter(v => v.status === 'learning').sort((a, b) => a.due.localeCompare(b.due))[0];
    $('#view').innerHTML = `
      <h2 class="h">Rien à réviser</h2>
      <div class="empty"><b>C'est fait pour aujourd'hui</b>
      ${next ? `Prochaine carte ${relDate(next.due)}.` : 'Ajoute des mots depuis un texte ou importe une liste.'}</div>`;
    return;
  }
  state.session = { queue: shuffle(cards), done: 0, total: cards.length, revealed: false };
  paintCard();
}

function shuffle(a) { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [b[i], b[j]] = [b[j], b[i]]; } return b; }

async function paintCard() {
  const s = state.session;
  if (!s.queue.length) {
    $('#view').innerHTML = `<h2 class="h">Session terminée</h2>
      <div class="empty"><b>${s.total} cartes</b>Reviens demain, la programmation s'occupe du reste.</div>`;
    refreshDueBadge();
    return;
  }
  const card = s.queue[0];
  const ctx = (await db.byIndex('contexts', 'byVocab', card.id))[0];
  const pv = preview(card, { targetRetention: state.user.targetRetention });
  const fmt = d => d === 0 ? "5 min" : d === 1 ? '1 j' : d < 30 ? `${d} j` : d < 365 ? `${Math.round(d / 30)} mois` : `${(d / 365).toFixed(1)} ans`;

  $('#view').innerHTML = `
    <div class="rev">
      <div class="rev__prog"><i style="width:${(s.done / s.total * 100).toFixed(1)}%"></i></div>
      <div class="rev__card" data-action="reveal">
        <div class="rev__front">${esc(card.form)}</div>
        ${s.revealed ? `
          <div class="rev__back">${esc(card.translation || '—')}</div>
          ${card.grammar ? `<div class="rev__hint">${esc(card.grammar)}</div>` : ''}
          ${ctx ? `<div class="rev__ctx">${esc(ctx.sentence)}</div>` : ''}
          <button class="btn btn--sm btn--ghost" data-action="speak" data-text="${esc(card.form)}">♪ écouter</button>
        ` : `<div class="rev__hint">toucher pour révéler</div>`}
      </div>
      ${s.revealed ? `
      <div class="rev__grades">
        <button data-g="1">Oublié<small>${fmt(pv[1])}</small></button>
        <button data-g="2">Difficile<small>${fmt(pv[2])}</small></button>
        <button data-g="3">Correct<small>${fmt(pv[3])}</small></button>
        <button data-g="4">Facile<small>${fmt(pv[4])}</small></button>
      </div>` : ''}
    </div>`;
}

async function grade(g) {
  const s = state.session;
  const card = s.queue.shift();
  const now = new Date();
  const next = schedule(card, g, { now, targetRetention: state.user.targetRetention });

  await db.put('reviews', {
    id: db.uid(), userId: state.user.id, vocabId: card.id,
    rating: g, reviewedAt: now.toISOString(),
    stateBefore: card.state, elapsedDays: next.elapsedDays,
    stabilityAfter: next.stability, difficultyAfter: next.difficulty,
    scheduledDays: next.scheduledDays,
  });

  const updated = { ...card, ...next };
  if (next.state === STATE.REVIEW && next.scheduledDays >= 21 && updated.status === 'learning') {
    // Une carte tenue 3 semaines n'est plus "en cours" : on la sort du lot.
    updated.status = 'known';
  }
  await db.put('vocab', updated);

  if (g === 1) s.queue.push(updated);   // repasse en fin de session
  else s.done++;

  s.revealed = false;
  await addXp(g === 1 ? 1 : 3);
  paintCard();
}

/* ---------------- Mots ---------------- */

async function viewWords() {
  const vocab = (await db.byIndex('vocab', 'byUser', state.user.id))
    .sort((a, b) => a.due.localeCompare(b.due));
  const learning = vocab.filter(v => v.status === 'learning');
  const known = vocab.filter(v => v.status === 'known');

  $('#view').innerHTML = `
    <h2 class="h">Mots</h2>
    <div class="grid2" style="margin-bottom:18px">
      <div class="metric"><b>${learning.length}</b><span>en cours</span></div>
      <div class="metric"><b>${known.length}</b><span>acquis</span></div>
    </div>
    <button class="btn btn--wide btn--ghost" data-action="import-csv">Importer une liste (CSV, TSV)</button>
    <hr class="hr">
    ${vocab.length ? `<div class="wlist">${vocab.slice(0, 300).map(v => `
      <button class="witem" data-word-id="${esc(v.id)}">
        <span class="dot dot--${v.status}"></span>
        <span>
          <span class="witem__w">${esc(v.form)}</span>
          <span class="witem__t"> · ${esc(v.translation || '—')}</span>
        </span>
        <span class="witem__due">${v.status === 'learning' ? relDate(v.due) : 'acquis'}</span>
      </button>`).join('')}</div>`
      : `<div class="empty"><b>Dictionnaire vide</b>Touche un mot dans un texte, ou importe une liste que tu as déjà.</div>`}`;
}

async function importCsvFlow() {
  const file = await io.pickFile('.csv,.tsv,.txt,text/csv,text/plain');
  if (!file) return;
  const rows = io.parseCSV(file.text);
  if (!rows.length) return toast('Fichier vide ou illisible.');
  const cols = rows[0].map((c, i) => `<option value="${i}">Colonne ${i + 1} — « ${esc(c.slice(0, 22))} »</option>`).join('');

  $('#view').innerHTML = `
    <h2 class="h">Importer une liste</h2>
    <p class="sub">${rows.length} lignes lues dans ${esc(file.name)}.</p>
    <div class="stack">
      <label class="field">Colonne du mot en ${LANGS[state.user.target].name}
        <select id="im-w">${cols}</select></label>
      <label class="field">Colonne de la traduction
        <select id="im-t">${cols}</select></label>
      <label class="field" style="flex-direction:row;align-items:center;gap:10px">
        <input type="checkbox" id="im-h" style="width:auto;min-height:0" checked>
        <span>La première ligne est un en-tête</span></label>
    </div>
    <div class="row" style="margin-top:18px">
      <button class="btn btn--ghost" data-action="cancel">Annuler</button>
      <button class="btn btn--primary" style="flex:1" data-action="run-import">Importer</button>
    </div>`;
  $('#im-t').selectedIndex = Math.min(1, rows[0].length - 1);
  state.pendingRows = rows;
}

async function runImport() {
  const rows = state.pendingRows || [];
  const res = await io.importVocab(rows, {
    userId: state.user.id, lang: state.user.target,
    colWord: +$('#im-w').value, colTranslation: +$('#im-t').value,
    hasHeader: $('#im-h').checked,
  });
  state.pendingRows = null;
  toast(`${res.added} mots ajoutés${res.skipped ? `, ${res.skipped} ignorés (doublons ou lignes vides)` : ''}.`, 4000);
  refreshDueBadge();
  location.hash = '#/words';
}

/* ---------------- Profil ---------------- */

async function viewProfile() {
  const u = state.user;
  const vocab = await db.byIndex('vocab', 'byUser', u.id);
  const reviews = await db.countIndex('reviews', 'byUser', u.id);
  const known = vocab.filter(v => v.status === 'known').length;

  $('#view').innerHTML = `
    <h2 class="h">${esc(u.pseudo)}</h2>
    <p class="sub">${LANGS[u.native].name} → ${LANGS[u.target].name} · niveau ${level(u.xp || 0)}</p>
    <div class="grid2">
      <div class="metric"><b>${known}</b><span>mots acquis</span></div>
      <div class="metric"><b>${reviews}</b><span>révisions faites</span></div>
      <div class="metric"><b>${u.streak || 0}</b><span>jours d'affilée</span></div>
      <div class="metric"><b>${u.xp || 0}</b><span>expérience</span></div>
    </div>

    <hr class="hr">
    <div class="k">Prononciation</div>
    <label class="field">Vitesse de lecture — <span id="rate-v">${u.ttsRate}</span>
      <input type="range" id="tts-rate" min="0.4" max="1.2" step="0.05" value="${u.ttsRate}">
    </label>
    <button class="btn btn--sm btn--ghost" data-action="speak" data-text="${u.target === 'ru' ? 'Здравствуйте' : u.target === 'uk' ? 'Доброго дня' : 'Bonjour'}">Tester la voix</button>
    ${voiceAvailable(u.target) ? '' : `<p class="sub" style="margin-top:10px;color:var(--warn)">Aucune voix ${LANGS[u.target].name} installée sur cet appareil. Réglages → Accessibilité → Synthèse vocale.</p>`}

    <hr class="hr">
    <div class="k">Sauvegarde</div>
    <p class="sub">Tout vit sur cet appareil. Sans export récent, un téléphone perdu emporte la progression.</p>
    <div class="stack">
      <button class="btn btn--wide" data-action="export">Exporter ma sauvegarde</button>
      <button class="btn btn--wide btn--ghost" data-action="import-profile">Restaurer une sauvegarde</button>
      <button class="btn btn--wide btn--ghost" data-action="switch-profile">Changer de profil</button>
    </div>`;
}

async function doExport() {
  const data = await io.exportProfile(state.user.id);
  const slug = state.user.pseudo.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  io.download(data, `sauvegarde-${slug}-${dayKey()}.json`);
  toast('Sauvegarde exportée.');
}

async function doImportProfile() {
  const file = await io.pickFile('.json,application/json');
  if (!file) return;
  try {
    const user = await io.importProfile(JSON.parse(file.text));
    toast(`Profil « ${user.pseudo} » restauré.`);
    await enter(user.id);
  } catch (e) {
    toast(e.message || 'Fichier illisible.', 4000);
  }
}

/* ---------------- Routeur ---------------- */

function route() {
  if (!state.user) return renderGate();
  const h = location.hash || '#/library';
  const [, path, arg] = h.split('/');
  $$('.tab').forEach(t => t.removeAttribute('aria-current'));
  const tab = $(`.tab[data-tab="${path}"]`);
  if (tab) tab.setAttribute('aria-current', 'page');
  $('#view').scrollTo?.(0, 0);
  window.scrollTo(0, 0);

  if (path === 'library') return viewLibrary();
  if (path === 'new-text') return viewNewText();
  if (path === 'read') return viewReader(arg);
  if (path === 'review') return viewReview();
  if (path === 'words') return viewWords();
  if (path === 'profile') return viewProfile();
  location.hash = '#/library';
}

/* ---------------- Événements ---------------- */

document.addEventListener('click', async (e) => {
  const slot = e.target.closest('[data-user]');
  if (slot) return enter(slot.dataset.user);

  const word = e.target.closest('.w');
  if (word) return openWord(word.dataset.w, word.dataset.at);

  const openText = e.target.closest('[data-open-text]');
  if (openText) { location.hash = '#/read/' + openText.dataset.openText; return; }

  const size = e.target.closest('[data-size]');
  if (size) {
    state.readerSize = Math.min(28, Math.max(15, state.readerSize + (+size.dataset.size)));
    $('#reader').style.fontSize = state.readerSize + 'px';
    return;
  }

  const g = e.target.closest('[data-g]');
  if (g) return grade(+g.dataset.g);

  const wid = e.target.closest('[data-word-id]');
  if (wid) {
    const v = await db.get('vocab', wid.dataset.wordId);
    state.text = null;
    return openWord(v.form, 0);
  }

  const a = e.target.closest('[data-action]')?.dataset.action;
  if (!a) return;

  switch (a) {
    case 'new-profile':     return renderNewProfile();
    case 'create-profile':  return createProfile();
    case 'back-gate':       state.user = null; return renderGate();
    case 'restore-backup':  return doImportProfile();
    case 'switch-profile':  state.user = null; await db.meta('currentUser', null); return renderGate();
    case 'new-text':        location.hash = '#/new-text'; return;
    case 'save-text':       return saveText();
    case 'cancel':          location.hash = location.hash === '#/new-text' ? '#/library' : '#/words'; route(); return;
    case 'back-library':    location.hash = '#/library'; return;
    case 'close-sheet':     return closeSheet();
    case 'reveal':
      if (state.session && !state.session.revealed) { state.session.revealed = true; paintCard(); }
      return;
    case 'speak': {
      const el = e.target.closest('[data-text]');
      speak(el.dataset.text, state.user.target, state.user.ttsRate);
      return;
    }
    case 'learn':  { const b = e.target.closest('[data-action]'); return saveWord(b.dataset.word, b.dataset.lemma, 'learning'); }
    case 'know':   { const b = e.target.closest('[data-action]'); return saveWord(b.dataset.word, b.dataset.lemma, 'known'); }
    case 'ignore': { const b = e.target.closest('[data-action]'); return saveWord(b.dataset.word, b.dataset.lemma, 'ignored'); }
    case 'import-csv':      return importCsvFlow();
    case 'run-import':      return runImport();
    case 'export':          return doExport();
    case 'import-profile':  return doImportProfile();
  }
});

document.addEventListener('input', async (e) => {
  if (e.target.id === 'tts-rate') {
    state.user.ttsRate = +e.target.value;
    $('#rate-v').textContent = e.target.value;
    await db.put('users', state.user);
  }
});

window.addEventListener('hashchange', route);

/* ---------------- Démarrage ---------------- */

(async function boot() {
  await db.open();
  const uid = await db.meta('currentUser');
  const user = uid ? await db.get('users', uid) : null;
  if (user) { state.user = user; $('#gate').hidden = true; $('#shell').hidden = false; paintTopbar(); if (!location.hash) location.hash = '#/library'; route(); }
  else renderGate();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
