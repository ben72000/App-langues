/* ==========================================================
   views/word-sheet.js — la feuille inférieure qui s'ouvre sur
   un mot : traduction, grammaire, contexte, actions d'apprentissage
   et pratique de prononciation. Composant partagé entre le lecteur
   (library.js) et la liste de mots (words.js) — ni l'un ni l'autre
   n'a besoin de l'importer directement : le clic sur un mot est
   intercepté par la délégation globale dans app.js.
   ========================================================== */

import * as db from '../db.js';
import { newCard } from '../fsrs.js';
import { LANGS, normalize, normalizePhrase, sentenceAt, lookup, similarity } from '../lang.js';
import { state, $, esc, toast, relDate } from '../state.js';
import { addXp } from '../session.js';
import { requestMic, startRecording, transcribeRecording, transcribeCloud } from '../speech.js';
import { viewReader } from './library.js';

export async function openWord(word, at) {
  const lang = state.user.target;
  const isPhrase = /\s/.test(word.trim());
  const key = normalizePhrase(word, lang);
  const existing = (await db.byIndex('vocab', 'byUserLemma', [state.user.id, key]))[0];
  // Le dictionnaire embarqué ne contient que des mots isolés.
  const dict = isPhrase
    ? { lemma: key, display: key, translation: null, grammar: null, found: false }
    : await lookup(word, lang);
  const sentence = state.text ? sentenceAt(state.text.content, +at) : '';

  const trad = existing?.translation || dict.translation;
  const gram = existing?.grammar || dict.grammar;

  $('#sheet-body').innerHTML = `
    <div class="row" style="align-items:flex-start;justify-content:space-between">
      <div>
        ${isPhrase ? '<div class="k" style="margin-bottom:4px">Expression</div>' : ''}
        <div class="sheet__word">${esc(word)}</div>
        ${!isPhrase && dict.lemma && dict.lemma !== key ? `<div class="sheet__lemma">forme de <b>${esc(dict.display || dict.lemma)}</b></div>` : ''}
      </div>
      <div class="row" style="gap:6px">
        <button class="btn btn--sm btn--ghost" data-action="speak" data-text="${esc(word)}" aria-label="Écouter">♪</button>
        <button class="btn btn--sm btn--ghost" id="mic-btn" data-action="practice-pronounce" data-text="${esc(word)}" data-lang="${lang}" aria-label="S'entraîner à prononcer">🎤</button>
      </div>
    </div>
    ${trad ? `<div class="sheet__trad">${esc(trad)}</div>` : `<div class="sheet__trad" style="color:var(--muted)">Pas encore de traduction — ajoute-la toi-même.</div>`}
    ${gram ? `<div class="sheet__gram">${esc(gram)}</div>` : ''}
    <div id="pronounce-result" class="sub" style="min-height:18px;margin-top:8px"></div>
    ${!trad ? `<label class="field" style="margin-top:12px">Traduction
        <input type="text" id="sh-trad" placeholder="En ${LANGS[state.user.native].name}"></label>` : ''}
    ${sentence && sentence !== word.trim() ? `<div class="sheet__ctx">${esc(sentence)}</div>` : ''}
    <div class="sheet__actions">
      ${existing && existing.status === 'learning'
        ? `<div class="card__meta">Déjà dans tes révisions · ${relDate(existing.due)}</div>`
        : `<button class="btn btn--primary" data-action="learn" data-word="${esc(word)}" data-lemma="${esc(dict.lemma || key)}">${isPhrase ? 'Apprendre cette expression' : 'Apprendre ce mot'}</button>`}
      <button class="btn btn--ghost" data-action="know" data-word="${esc(word)}" data-lemma="${esc(dict.lemma || key)}">Je ${isPhrase ? 'la' : 'le'} connais déjà</button>
      <button class="btn btn--ghost" data-action="ignore" data-word="${esc(word)}" data-lemma="${esc(dict.lemma || key)}">Ignorer${isPhrase ? '' : ' (nom propre)'}</button>
    </div>`;
  $('#sheet').hidden = false;
  $('#scrim').hidden = false;
  $('#sheet').dataset.at = at;
}

export function closeSheet() {
  $('#sheet').hidden = true;
  $('#scrim').hidden = true;
  if (state.rec) { clearTimeout(state.recTimeout); state.rec.stop(); state.rec = null; }
}

export async function saveWord(word, lemma, status) {
  const lang = state.user.target;
  const isPhrase = /\s/.test(word.trim());
  // Pour une expression, la clé vient du texte complet : le « lemme »
  // renvoyé par le dictionnaire ne concerne qu'un mot isolé.
  const key = isPhrase ? normalizePhrase(word, lang) : normalizePhrase(lemma || word, lang);
  const existing = (await db.byIndex('vocab', 'byUserLemma', [state.user.id, key]))[0];
  const manual = $('#sh-trad')?.value.trim();
  const dict = isPhrase ? { translation: '', grammar: '' } : await lookup(word, lang);
  const now = new Date();

  const row = existing ? { ...existing, status } : {
    id: db.uid(), userId: state.user.id, lang,
    form: word.replace(/\s+/g, ' ').trim(), lemma: key,
    translation: manual || dict.translation || '',
    grammar: dict.grammar || '',
    isPhrase,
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

/* ---------------- Prononciation ---------------- */

export async function togglePronunciation(word, lang) {
  const btn = $('#mic-btn');
  const out = $('#pronounce-result');
  if (!btn || !out || state.recPending) return;

  if (state.rec) {
    state.recPending = true;
    clearTimeout(state.recTimeout);
    btn.textContent = '…';
    btn.disabled = true;
    const blob = await state.rec.stop();
    state.rec = null;
    const key = state.user.groqApiKey;
    out.textContent = key
      ? 'Reconnaissance via Groq…'
      : 'Reconnaissance en cours… (la première fois, ça télécharge un petit modèle)';
    try {
      let heard;
      if (key) {
        try {
          heard = await transcribeCloud(blob, lang, key);
        } catch {
          out.textContent = 'Groq indisponible, bascule sur le modèle local…';
          heard = await transcribeRecording(blob, lang);
        }
      } else {
        heard = await transcribeRecording(blob, lang);
      }
      renderPronounceResult(word, heard, lang);
    } catch (e) {
      out.textContent = e.message || 'Reconnaissance impossible.';
    } finally {
      btn.textContent = '🎤';
      btn.disabled = false;
      state.recPending = false;
    }
    return;
  }

  state.recPending = true;
  btn.textContent = '…';
  btn.disabled = true;
  out.textContent = '';
  try {
    const stream = await requestMic();
    state.rec = startRecording(stream);
    btn.textContent = '⏹';
    out.textContent = 'Écoute… touche ⏹ quand tu as fini';
    state.recTimeout = setTimeout(() => { if (state.rec) togglePronunciation(word, lang); }, 5000);
  } catch {
    out.textContent = "Micro indisponible — vérifie l'autorisation dans Réglages.";
  } finally {
    btn.disabled = false;
    state.recPending = false;
  }
}

function renderPronounceResult(target, heard, lang) {
  const out = $('#pronounce-result');
  if (!out) return;
  const clean = (s) => normalize(s, lang).replace(/[^\p{L}\p{M}']/gu, '');
  const a = clean(target), b = clean(heard);
  if (!b) { out.textContent = 'Rien entendu — réessaie.'; return; }
  const sim = similarity(a, b);
  if (sim >= 0.92) {
    out.innerHTML = `<span style="color:var(--ok)">✓ Bien prononcé</span>`;
  } else if (sim >= 0.6) {
    out.innerHTML = `Proche — j'ai entendu « ${esc(heard)} »`;
  } else {
    out.innerHTML = `J'ai entendu « ${esc(heard)} », pas tout à fait <b>${esc(target)}</b>. Réessaie ?`;
  }
}
