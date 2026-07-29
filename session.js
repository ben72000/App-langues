/* ==========================================================
   session.js — tout ce qui concerne le profil actif : entrée
   dans un profil, barre du haut, XP, série, badge de révisions
   dues. Utilisé depuis à peu près tous les écrans.
   ========================================================== */

import * as db from './db.js';
import { state, $, dayKey } from './state.js';

/**
 * Entre dans un profil et affiche l'app. Force le routeur à
 * réagir même si le hash ne change pas (ex: on relance sur
 * '#/library' alors qu'on y était déjà) — voir la note sur
 * l'événement hashchange manuel plus bas.
 */
export async function enter(userId) {
  state.user = await db.get('users', userId);
  await db.meta('currentUser', userId);
  $('#gate').hidden = true;
  $('#shell').hidden = false;
  $('.topbar').hidden = false;
  $('.tabs').hidden = false;
  paintTopbar();
  location.hash = '#/library';
  // Le routeur (router.js) écoute 'hashchange'. Si le hash était déjà
  // '#/library', l'affecter à nouveau ne déclenche rien nativement —
  // on force donc l'événement plutôt que d'importer router.js ici
  // (ce qui créerait une dépendance circulaire session <-> router).
  window.dispatchEvent(new Event('hashchange'));
}

export function paintTopbar() {
  const u = state.user; if (!u) return;
  $('#tb-initial').textContent = u.pseudo.slice(0, 1).toUpperCase();
  $('#tb-pseudo').textContent = u.pseudo;
  $('#tb-pair').textContent = `${u.native} → ${u.target}`;
  $('#tb-streak').textContent = u.streak || 0;
  $('#tb-xp').textContent = u.xp || 0;
  refreshDueBadge();
}

export async function dueCards() {
  const now = new Date().toISOString();
  const all = await db.byIndex('vocab', 'byUser', state.user.id);
  return all.filter(v => v.status === 'learning' && v.due <= now);
}

export async function refreshDueBadge() {
  const n = (await dueCards()).length;
  const b = $('#tab-due');
  b.textContent = n; b.hidden = n === 0;
}

/** Crédite de l'XP et met à jour la série de jours d'affilée. */
export async function addXp(n) {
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
