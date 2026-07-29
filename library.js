/* ==========================================================
   views/library.js — liste des textes, ajout d'un texte
   (collé ou importé PDF/Word), lecteur immersif.
   ========================================================== */

import * as db from '../db.js';
import { LANGS, tokenize, normalize } from '../lang.js';
import { state, $, esc, toast } from '../state.js';
import { pickBinaryFile, extractPdfText, extractDocxText } from '../files.js';

export async function viewLibrary() {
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
