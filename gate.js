/* ==========================================================
   views/gate.js — écran de démarrage : choisir un profil ou
   en créer un nouveau. Pas de dépendance vers router.js —
   voir la note dans session.js sur la boucle évitée.
   ========================================================== */

import * as db from '../db.js';
import { LANGS, voiceAvailable } from '../lang.js';
import { $, esc, toast, level } from '../state.js';
import { enter } from '../session.js';

export async function renderGate() {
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

export function renderNewProfile() {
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

export async function createProfile() {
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
