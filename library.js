/* ==========================================================
   views/library.js — liste des textes, ajout d'un texte
   (collé ou importé PDF/Word), lecteur immersif.
   ========================================================== */

import * as db from '../db.js';
import { LANGS, tokenize, normalize } from '../lang.js';
import { state, $, esc, toast } from '../state.js';
import { pickBinaryFile, extractPdfText, extractDocxText } from '../files.js';
import { loadCatalog, catalogText } from '../catalog.js';
import { renderExtras } from './reader-extras.js';

export async function viewLibrary() {
  const texts = (await db.byIndex('texts', 'byUser', state.user.id))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const catalog = (await loadCatalog(state.user.target)).texts || [];
  const readFromCat = texts.filter(t => t.catalogId && t.readAt).length;
  $('#view').innerHTML = `
    <h2 class="h">Textes</h2>
    <p class="sub">Colle un article, un extrait de livre, un message. Chaque texte devient une source de mots.</p>
    ${catalog.length ? `
      <button class="card card--link card--lib" data-action="open-catalog">
        <div class="card__title">Bibliothèque · ${catalog.length} textes par niveau</div>
        <div class="card__meta">
          <span>${[...new Set(catalog.map(c => c.level))].join(' → ')}</span>
          <span>audio, traduction, grammaire, questions</span>
          ${readFromCat ? `<span>${readFromCat} lu${readFromCat > 1 ? 's' : ''}</span>` : ''}
        </div>
      </button>` : ''}
    <button class="btn btn--primary btn--wide" data-action="new-text">Ajouter un texte</button>
    <hr class="hr">
    ${texts.length ? texts.map(t => `
      <button class="card card--link" data-open-text="${esc(t.id)}">
        <div class="card__title">${t.level ? `<span class="lvl lvl--${esc(t.level)}">${esc(t.level)}</span> ` : ''}${esc(t.title)}</div>
        <div class="card__meta">
          <span>${t.wordCount} mots</span>
          <span>${new Date(t.createdAt).toLocaleDateString('fr-FR')}</span>
          ${t.readAt ? '<span class="lvl-status is-done">✓ lu</span>' : ''}
        </div>
      </button>`).join('')
      : `<div class="empty"><b>Rien à lire pour l'instant</b>${catalog.length ? 'Ouvre la bibliothèque ou ajoute' : 'Ajoute'} un premier texte pour commencer à collecter du vocabulaire.</div>`}`;
}

export function viewNewText() {
  $('#view').innerHTML = `
    <h2 class="h">Ajouter un texte</h2>
    <p class="sub">En ${LANGS[state.user.target].name}.</p>
    <button class="btn btn--ghost btn--wide" data-action="import-file">Importer un PDF ou un Word (.docx)</button>
    <p class="sub" style="margin:8px 0 18px">Nécessite une connexion la première fois. Ou colle le texte toi-même :</p>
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

export async function importFileFlow() {
  const file = await pickBinaryFile('.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  if (!file) return;
  const ext = file.name.toLowerCase().split('.').pop();
  if (ext !== 'pdf' && ext !== 'docx') { toast('Utilise un fichier .pdf ou .docx'); return; }
  toast(ext === 'pdf' ? 'Lecture du PDF…' : 'Lecture du document Word…', 20000);
  try {
    const text = ext === 'pdf' ? await extractPdfText(file.buffer) : await extractDocxText(file.buffer);
    if (!text) {
      toast(ext === 'pdf'
        ? "Aucun texte trouvé — ce PDF est peut-être un scan (image), pas du texte."
        : 'Aucun texte trouvé dans ce document.', 5000);
      return;
    }
    const body = $('#nt-body');
    const title = $('#nt-title');
    if (body) body.value = text;
    if (title && !title.value.trim()) title.value = file.name.replace(/\.(pdf|docx)$/i, '');
    toast("Texte extrait — relis-le avant d'enregistrer.", 3500);
  } catch (e) {
    toast(e.message || 'Extraction impossible.', 5000);
  }
}

export async function saveText() {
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

export async function viewReader(id) {
  const t = await db.get('texts', id);
  if (!t) { location.hash = '#/library'; return; }

  // Texte du catalogue : le contenu fait foi côté catalogue, pour qu'une
  // correction livrée avec une mise à jour arrive aussi dans les profils.
  // Sans risque pour les mots déjà enregistrés : `contexts` garde la
  // phrase elle-même, pas une position dans le texte.
  const c = t.catalogId ? await catalogText(state.user.target, t.catalogId) : null;
  if (c && c.content !== t.content) {
    t.content = c.content;
    t.title = c.title;
    t.wordCount = (c.content.match(/[\p{L}\p{M}]+/gu) || []).length;
    await db.put('texts', t);
  }
  state.text = t;

  const vocab = await db.byIndex('vocab', 'byUser', state.user.id);
  const lang = state.user.target;
  const byLemma = new Map(vocab.map(v => [v.lemma, v]));

  // Un seul flux de jetons : les décalages restent exacts sur le
  // texte brut, ce dont dépend l'extraction de la phrase source.
  // Les sauts de ligne sont rendus par white-space: pre-wrap.
  const tokens = tokenize(t.content);
  const at = [];
  let offset = 0;
  for (const tk of tokens) { at.push(offset); offset += tk.t.length; }
  state.readerTokens = tokens;
  state.readerAt = at;

  // Repérage des expressions déjà enregistrées : on compare des suites
  // de mots, en ignorant la ponctuation intercalée. Les plus longues
  // d'abord, pour qu'une expression ne soit pas mangée par une plus courte.
  const wordPos = [];
  tokens.forEach((tk, i) => { if (tk.w) wordPos.push(i); });
  const normWords = wordPos.map(i => normalize(tokens[i].t, lang));
  const phrases = vocab
    .filter(v => v.lemma.includes(' '))
    .map(v => ({ words: v.lemma.split(' '), entry: v }))
    .sort((a, b) => b.words.length - a.words.length);

  const claim = new Array(tokens.length).fill(null);
  for (let wi = 0; wi < wordPos.length; wi++) {
    for (const ph of phrases) {
      const n = ph.words.length;
      if (wi + n > wordPos.length) continue;
      let ok = true;
      for (let k = 0; k < n; k++) {
        if (normWords[wi + k] !== ph.words[k]) { ok = false; break; }
      }
      if (!ok) continue;
      const st = wordPos[wi], en = wordPos[wi + n - 1];
      for (let ti = st; ti <= en; ti++) claim[ti] = { entry: ph.entry, st, en };
      wi += n - 1;
      break;
    }
  }

  const statusClass = (s) => s === 'learning' ? ' is-learning' : s === 'known' ? ' is-known' : '';

  // Tous les jetons deviennent des éléments, y compris la ponctuation :
  // c'est ce qui permet de surligner une sélection sans trous.
  const html = tokens.map((tk, i) => {
    const c = claim[i];
    if (c) {
      const phraseText = t.content.slice(at[c.st], at[c.en] + tokens[c.en].t.length);
      return `<span class="w w--phrase${statusClass(c.entry.status)}" data-i="${i}" data-w="${esc(phraseText)}" data-at="${at[c.st]}">${esc(tk.t)}</span>`;
    }
    if (!tk.w) return `<span class="t" data-i="${i}">${esc(tk.t)}</span>`;
    const known = byLemma.get(normalize(tk.t, lang));
    return `<span class="w${known ? statusClass(known.status) : ''}" data-i="${i}" data-w="${esc(tk.t)}" data-at="${at[i]}">${esc(tk.t)}</span>`;
  }).join('');

  $('#view').innerHTML = `
    <div class="reader__bar">
      <button class="btn btn--sm btn--ghost" data-action="${t.catalogId ? 'open-catalog' : 'back-library'}">‹</button>
      <span class="reader__title">${esc(t.title)}</span>
      <button class="btn btn--sm btn--ghost" id="listen-btn" data-action="listen">${state.listening ? '■ Arrêter' : '♪ Écouter'}</button>
      <span class="reader__size">
        <button class="btn btn--sm btn--ghost" data-size="-1">A−</button>
        <button class="btn btn--sm btn--ghost" data-size="1">A+</button>
      </span>
    </div>
    <p class="sub reader__hint">Touche un mot. Appui long puis glisse pour enregistrer une expression entière.</p>
    <div class="reader__text" id="reader" style="font-size:${state.readerSize}px">${html}</div>
    <div id="extras" class="extras">${renderExtras(t, c)}</div>`;

  attachSelection();
}

/**
 * Sélection multi-mots : appui long pour ancrer, glissement pour étendre,
 * relâchement pour ouvrir la fiche. Un simple toucher reste un toucher —
 * le geste ne se déclenche qu'après 380 ms sans mouvement, pour ne pas
 * confisquer le défilement.
 *
 * N'appelle pas openWord() directement : émet un événement que app.js
 * intercepte. Sans ça, library.js et word-sheet.js s'importeraient
 * mutuellement (word-sheet.js importe déjà viewReader).
 */
function attachSelection() {
  const reader = $('#reader');
  if (!reader) return;

  let anchor = null, focus = null, timer = null, active = false;
  let startX = 0, startY = 0;

  const idxOf = (el) => {
    const node = el?.closest?.('[data-i]');
    return node ? +node.dataset.i : null;
  };

  const paint = () => {
    const lo = Math.min(anchor, focus), hi = Math.max(anchor, focus);
    for (const s of reader.querySelectorAll('[data-i]')) {
      const i = +s.dataset.i;
      s.classList.toggle('is-sel', i >= lo && i <= hi);
    }
  };

  const clearPaint = () => {
    for (const s of reader.querySelectorAll('.is-sel')) s.classList.remove('is-sel');
  };

  const stop = () => {
    clearTimeout(timer); timer = null;
    active = false;
    reader.classList.remove('is-selecting');
    clearPaint();
    anchor = focus = null;
  };

  reader.addEventListener('pointerdown', (e) => {
    const i = idxOf(e.target);
    if (i === null) return;
    startX = e.clientX; startY = e.clientY;
    anchor = focus = i;
    clearTimeout(timer);
    timer = setTimeout(() => {
      active = true;
      reader.classList.add('is-selecting');
      paint();
      navigator.vibrate?.(12);
    }, 380);
  });

  reader.addEventListener('pointermove', (e) => {
    if (!active) {
      // Un doigt qui bouge avant l'appui long = un défilement, pas une sélection.
      if (timer && (Math.abs(e.clientX - startX) > 10 || Math.abs(e.clientY - startY) > 10)) {
        clearTimeout(timer); timer = null;
      }
      return;
    }
    e.preventDefault();
    const i = idxOf(document.elementFromPoint(e.clientX, e.clientY));
    if (i !== null && i !== focus) { focus = i; paint(); }
  });

  reader.addEventListener('pointerup', () => {
    clearTimeout(timer); timer = null;
    if (!active) { anchor = focus = null; return; }
    let lo = Math.min(anchor, focus), hi = Math.max(anchor, focus);
    stop();

    const toks = state.readerTokens, offs = state.readerAt;
    while (lo <= hi && !toks[lo].w) lo++;   // rogne la ponctuation aux extrémités
    while (hi >= lo && !toks[hi].w) hi--;
    if (hi < lo) return;

    const text = state.text.content.slice(offs[lo], offs[hi] + toks[hi].t.length);
    // Empêche le clic de fin de geste de rouvrir le mot sous le doigt.
    state.suppressWordClick = true;
    setTimeout(() => { state.suppressWordClick = false; }, 400);
    reader.dispatchEvent(new CustomEvent('reader:select', {
      bubbles: true,
      detail: { text, at: offs[lo] },
    }));
  });

  reader.addEventListener('pointercancel', stop);
  reader.addEventListener('contextmenu', (e) => { if (active) e.preventDefault(); });
}
