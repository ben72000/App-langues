/* ==========================================================
   views/words.js — dictionnaire personnel et import rapide
   de listes de vocabulaire (CSV/TSV).
   ========================================================== */

import * as db from '../db.js';
import { LANGS } from '../lang.js';
import { state, $, esc, toast, relDate } from '../state.js';
import { refreshDueBadge } from '../session.js';
import { pickFile, parseCSV, importVocab } from '../backup.js';

export async function viewWords() {
  const vocab = (await db.byIndex('vocab', 'byUser', state.user.id))
    .sort((a, b) => a.due.localeCompare(b.due));
  const learning = vocab.filter(v => v.status === 'learning');
  const known = vocab.filter(v => v.status === 'known');
  const phrases = vocab.filter(v => v.lemma.includes(' '));

  $('#view').innerHTML = `
    <h2 class="h">Mots</h2>
    <div class="grid2" style="margin-bottom:18px">
      <div class="metric"><b>${learning.length}</b><span>en cours</span></div>
      <div class="metric"><b>${known.length}</b><span>acquis</span></div>
    </div>
    ${phrases.length ? `<p class="sub" style="margin-top:-8px">dont ${phrases.length} expression${phrases.length > 1 ? 's' : ''}</p>` : ''}
    <button class="btn btn--wide btn--ghost" data-action="import-csv">Importer une liste (CSV, TSV)</button>
    <hr class="hr">
    ${vocab.length ? `<div class="wlist">${vocab.slice(0, 300).map(v => `
      <button class="witem" data-word-id="${esc(v.id)}">
        <span class="dot dot--${v.status}"></span>
        <span>
          <span class="witem__w${v.lemma.includes(' ') ? ' witem__w--phrase' : ''}">${esc(v.form)}</span>
          <span class="witem__t"> · ${esc(v.translation || '—')}</span>
        </span>
        <span class="witem__due">${v.status === 'learning' ? relDate(v.due) : 'acquis'}</span>
      </button>`).join('')}</div>`
      : `<div class="empty"><b>Dictionnaire vide</b>Touche un mot dans un texte, ou importe une liste que tu as déjà.</div>`}`;
}

export async function importCsvFlow() {
  const file = await pickFile('.csv,.tsv,.txt,text/csv,text/plain');
  if (!file) return;
  const rows = parseCSV(file.text);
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

export async function runImport() {
  const rows = state.pendingRows || [];
  const res = await importVocab(rows, {
    userId: state.user.id, lang: state.user.target,
    colWord: +$('#im-w').value, colTranslation: +$('#im-t').value,
    hasHeader: $('#im-h').checked,
  });
  state.pendingRows = null;
  toast(`${res.added} mots ajoutés${res.skipped ? `, ${res.skipped} ignorés (doublons ou lignes vides)` : ''}.`, 4000);
  refreshDueBadge();
  location.hash = '#/words';
}
