/* ==========================================================
   views/reader-extras.js — tout ce qui s'affiche sous le texte
   dans le lecteur : traduction, notes de grammaire, questions
   de compréhension, « j'ai fini ce texte », et la lecture à
   voix haute du texte entier.

   Séparé de library.js pour que le lecteur reste centré sur le
   texte et la sélection de mots. Ne connaît pas library.js :
   il travaille sur state.text et repeint seulement #extras.
   ========================================================== */

import * as db from '../db.js';
import { speakText, stopSpeaking } from '../lang.js';
import { catalogText } from '../catalog.js';
import { state, $, esc, toast } from '../state.js';
import { addXp } from '../session.js';

/** Mélange stable : les options restent à la même place d'un affichage à l'autre. */
function order(n, seed) {
  let h = 2166136261;
  for (const ch of seed) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  const idx = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
    const j = h % (i + 1);
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx;
}

function quizHtml(t, quiz) {
  const answers = t.quizAnswers || {};
  const good = quiz.filter((q, i) => answers[i] === q.answer).length;
  const all = Object.keys(answers).length === quiz.length;
  return `
    <section class="extra extra--quiz">
      <div class="k">As-tu compris ? ${all ? `· ${good}/${quiz.length}` : ''}</div>
      ${quiz.map((q, qi) => {
        const chosen = answers[qi];
        const done = chosen !== undefined;
        return `
          <div class="quiz">
            <div class="quiz__q">${esc(q.q)}
              <button class="btn btn--sm btn--ghost quiz__ear" data-action="speak" data-text="${esc(q.q)}" aria-label="Écouter la question">♪</button>
            </div>
            <div class="quiz__opts">
              ${order(q.options.length, t.catalogId + qi).map(oi => {
                let cls = '';
                if (done && oi === q.answer) cls = ' is-right';
                else if (done && oi === chosen) cls = ' is-wrong';
                return `<button class="quiz__opt${cls}" data-quiz="${qi}" data-opt="${oi}"${done ? ' disabled' : ''}>${esc(q.options[oi])}</button>`;
              }).join('')}
            </div>
          </div>`;
      }).join('')}
    </section>`;
}

/** HTML complet du bas du lecteur. `c` = entrée du catalogue, ou null pour un texte perso. */
export function renderExtras(t, c) {
  const paras = t.content.split(/\n{2,}/);
  const tr = c?.translation?.length === paras.length ? c.translation : null;
  return `
    ${tr ? `
      <details class="extra">
        <summary>Traduction</summary>
        ${tr.map((p, i) => `
          <div class="tr">
            <div class="tr__ru">${esc(paras[i])}</div>
            <div class="tr__fr">${esc(p)}</div>
          </div>`).join('')}
      </details>` : ''}
    ${c?.notes?.length ? `
      <details class="extra extra--rule">
        <summary>Grammaire du texte <span class="extra__n">${c.notes.length}</span></summary>
        ${c.notes.map(n => `
          <div class="note">
            <div class="note__t">${esc(n.title)}</div>
            <div class="note__b">${esc(n.body)}</div>
          </div>`).join('')}
      </details>` : ''}
    ${c?.quiz?.length ? quizHtml(t, c.quiz) : ''}
    <div class="extra extra--end">
      ${t.readAt
        ? `<div class="card__meta">✓ Texte lu le ${new Date(t.readAt).toLocaleDateString('fr-FR')}</div>`
        : `<button class="btn btn--primary btn--wide" data-action="mark-read">J'ai fini ce texte</button>`}
    </div>`;
}

async function repaint() {
  const box = $('#extras');
  if (!box || !state.text) return;
  const c = state.text.catalogId ? await catalogText(state.user.target, state.text.catalogId) : null;
  box.innerHTML = renderExtras(state.text, c);
}

export async function answerQuiz(qi, oi) {
  const t = state.text;
  if (!t?.catalogId) return;
  const c = await catalogText(state.user.target, t.catalogId);
  const q = c?.quiz?.[qi];
  if (!q) return;
  t.quizAnswers = { ...(t.quizAnswers || {}) };
  if (t.quizAnswers[qi] !== undefined) return;
  t.quizAnswers[qi] = oi;
  await db.put('texts', t);
  if (oi === q.answer) { await addXp(2); toast('Bonne réponse'); }
  else toast('Pas tout à fait — la bonne réponse est en vert.', 3000);
  const open = [...document.querySelectorAll('#extras details')].map(d => d.open);
  await repaint();
  document.querySelectorAll('#extras details').forEach((d, i) => { d.open = !!open[i]; });
}

export async function markRead() {
  const t = state.text;
  if (!t || t.readAt) return;
  t.readAt = new Date().toISOString();
  await db.put('texts', t);
  await addXp(15);
  toast('Bravo ! +15 xp');
  await repaint();
}

/** Bouton ♪ du lecteur : lit tout le texte, ou s'arrête si une lecture est en cours. */
export function toggleListen() {
  const btn = $('#listen-btn');
  const reset = () => { state.listening = false; if (btn) btn.textContent = '♪ Écouter'; };
  if (state.listening) { stopSpeaking(); reset(); return; }
  if (!state.text) return;
  const ok = speakText(state.text.content, state.user.target, state.user.ttsRate, reset);
  if (!ok) return toast('Synthèse vocale indisponible sur cet appareil.');
  state.listening = true;
  if (btn) btn.textContent = '■ Arrêter';
}
