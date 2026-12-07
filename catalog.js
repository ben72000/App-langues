/* ==========================================================
   views/catalog.js — la bibliothèque de textes gradués, rangée
   par niveau. Ouvrir un texte le copie dans le profil (magasin
   `texts`) la première fois, puis renvoie vers le lecteur.
   ========================================================== */

import * as db from '../db.js';
import { LEVELS, LEVEL_LABELS, loadCatalog, catalogText } from '../catalog.js';
import { state, $, esc, toast } from '../state.js';

// Nom de la langue en français, pour la phrase d'accueil.
const LANG_FR = { ru: 'russe', uk: 'ukrainien', fr: 'français' };

const countWords = (s) => (s.match(/[\p{L}\p{M}]+/gu) || []).length;

export async function viewCatalog() {
  const lang = state.user.target;
  const { texts = [] } = await loadCatalog(lang);
  const mine = await db.byIndex('texts', 'byUser', state.user.id);
  const byCat = new Map(mine.filter(t => t.catalogId).map(t => [t.catalogId, t]));

  const status = (c) => {
    const t = byCat.get(c.id);
    if (!t) return '';
    if (t.readAt) return '<span class="lvl-status is-done">✓ lu</span>';
    return '<span class="lvl-status">commencé</span>';
  };

  const groups = LEVELS
    .map(lv => ({ lv, items: texts.filter(t => t.level === lv) }))
    .filter(g => g.items.length);

  const done = texts.filter(c => byCat.get(c.id)?.readAt).length;

  $('#view').innerHTML = `
    <div class="reader__bar">
      <button class="btn btn--sm btn--ghost" data-action="back-library">‹</button>
      <span class="reader__title">Bibliothèque</span>
    </div>
    ${texts.length ? `
      <p class="sub">Des textes écrits pour apprendre le ${esc(LANG_FR[lang] || lang)}, du plus simple au plus riche. Chaque mot est dans le dictionnaire, avec traduction, notes de grammaire et questions de compréhension. ${done ? `<b>${done}/${texts.length}</b> lus.` : ''}</p>
      ${groups.map(g => `
        <div class="k lvl-head"><span class="lvl lvl--${g.lv}">${g.lv}</span> ${esc(LEVEL_LABELS[g.lv] || '')}</div>
        ${g.items.map(c => `
          <button class="card card--link" data-catalog="${esc(c.id)}">
            <div class="card__title">${esc(c.title)}</div>
            <div class="card__meta">
              <span>${esc(c.topic)}</span>
              <span>${countWords(c.content)} mots</span>
              ${status(c)}
            </div>
          </button>`).join('')}`).join('')}`
    : `<div class="empty"><b>Pas encore de textes pour cette langue</b>La bibliothèque existe pour l'instant en russe. Tu peux toujours ajouter tes propres textes.</div>`}`;
}

/** Ouvre un texte du catalogue : le copie dans le profil s'il n'y est pas encore. */
export async function openCatalogText(catalogId) {
  const lang = state.user.target;
  const mine = await db.byIndex('texts', 'byUser', state.user.id);
  let t = mine.find(x => x.catalogId === catalogId);
  if (!t) {
    const c = await catalogText(lang, catalogId);
    if (!c) return toast('Texte introuvable.');
    t = {
      id: db.uid(), userId: state.user.id,
      title: c.title, content: c.content,
      sourceType: 'catalog', catalogId: c.id, level: c.level,
      wordCount: countWords(c.content),
      createdAt: new Date().toISOString(),
    };
    await db.put('texts', t);
  }
  location.hash = '#/read/' + t.id;
}
