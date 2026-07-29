/* ==========================================================
   views/review.js — session de révision quotidienne, notée
   selon l'algorithme FSRS (voir fsrs.js).
   ========================================================== */

import * as db from '../db.js';
import { schedule, preview, STATE } from '../fsrs.js';
import { state, $, esc, relDate } from '../state.js';
import { dueCards, refreshDueBadge, addXp } from '../session.js';

export async function viewReview() {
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

function shuffle(a) {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.random() * (i + 1) | 0;
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}

export async function paintCard() {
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
  const fmt = d => d === 0 ? '5 min' : d === 1 ? '1 j' : d < 30 ? `${d} j` : d < 365 ? `${Math.round(d / 30)} mois` : `${(d / 365).toFixed(1)} ans`;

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

export async function grade(g) {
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

  if (g === 1) s.queue.push(updated); // repasse en fin de session
  else s.done++;

  s.revealed = false;
  await addXp(g === 1 ? 1 : 3);
  paintCard();
}
