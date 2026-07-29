/* ==========================================================
   state.js — état partagé et utilitaires DOM.
   Aucune dépendance : c'est la base sur laquelle tout le reste
   s'appuie. Ne jamais importer un autre module ici.
   ========================================================== */

/** État vivant de la session en cours (profil actif, texte ouvert, session de révision…). */
export const state = {
  user: null,
  text: null,
  session: null,
  readerSize: 19,
  rec: null,          // contrôleur d'enregistrement micro en cours, le cas échéant
  recPending: false,
  recTimeout: null,
  groqKeyTimer: null,
  pendingRows: null,  // lignes CSV en attente de confirmation d'import
};

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

/** Affiche un message furtif en bas d'écran. */
export function toast(msg, ms = 2400) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, ms);
}

export function relDate(iso) {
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

export function dayKey(d = new Date()) { return d.toISOString().slice(0, 10); }

/** Niveau affiché à partir de l'XP total (courbe racine carrée). */
export function level(xp) { return Math.max(1, Math.floor(Math.sqrt(xp / 50)) + 1); }
