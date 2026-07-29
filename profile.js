/* ==========================================================
   views/profile.js — statistiques du profil, réglages de
   prononciation (vitesse TTS, clé Groq optionnelle), et
   gestion de la sauvegarde (export/import/changement de profil).
   ========================================================== */

import * as db from '../db.js';
import { LANGS, voiceAvailable } from '../lang.js';
import { state, $, esc, toast, dayKey, level } from '../state.js';
import { enter } from '../session.js';
import { exportProfile, download, importProfile, pickFile } from '../backup.js';

export async function viewProfile() {
  const u = state.user;
  const vocab = await db.byIndex('vocab', 'byUser', u.id);
  const reviews = await db.countIndex('reviews', 'byUser', u.id);
  const known = vocab.filter(v => v.status === 'known').length;

  $('#view').innerHTML = `
    <h2 class="h">${esc(u.pseudo)}</h2>
    <p class="sub">${LANGS[u.native].name} → ${LANGS[u.target].name} · niveau ${level(u.xp || 0)}</p>
    <div class="grid2">
      <div class="metric"><b>${known}</b><span>mots acquis</span></div>
      <div class="metric"><b>${reviews}</b><span>révisions faites</span></div>
      <div class="metric"><b>${u.streak || 0}</b><span>jours d'affilée</span></div>
      <div class="metric"><b>${u.xp || 0}</b><span>expérience</span></div>
    </div>

    <hr class="hr">
    <div class="k">Prononciation</div>
    <label class="field">Vitesse de lecture — <span id="rate-v">${u.ttsRate}</span>
      <input type="range" id="tts-rate" min="0.4" max="1.2" step="0.05" value="${u.ttsRate}">
    </label>
    <button class="btn btn--sm btn--ghost" data-action="speak" data-text="${u.target === 'ru' ? 'Здравствуйте' : u.target === 'uk' ? 'Доброго дня' : 'Bonjour'}">Tester la voix</button>
    ${voiceAvailable(u.target) ? '' : `<p class="sub" style="margin-top:10px;color:var(--warn)">Aucune voix ${LANGS[u.target].name} installée sur cet appareil. Réglages → Accessibilité → Synthèse vocale.</p>`}

    <hr class="hr">
    <div class="k">Reconnaissance vocale (prononciation)</div>
    <p class="sub">Sans clé : modèle intégré, gratuit, hors ligne après le premier essai. Avec une clé Groq (gratuite, sans carte) : nettement plus précis, via internet.</p>
    <label class="field">Clé API Groq — optionnel
      <input type="password" id="groq-key" placeholder="gsk_…" value="${esc(u.groqApiKey || '')}" autocomplete="off" autocapitalize="off" spellcheck="false">
    </label>
    <p class="sub" style="margin-top:6px">Reste uniquement sur cet appareil — jamais sur GitHub, jamais dans une sauvegarde exportée. À obtenir sur console.groq.com (gratuit).</p>

    <hr class="hr">
    <div class="k">Sauvegarde</div>
    <p class="sub">Tout vit sur cet appareil. Sans export récent, un téléphone perdu emporte la progression.</p>
    <div class="stack">
      <button class="btn btn--wide" data-action="export">Exporter ma sauvegarde</button>
      <button class="btn btn--wide btn--ghost" data-action="import-profile">Restaurer une sauvegarde</button>
      <button class="btn btn--wide btn--ghost" data-action="switch-profile">Changer de profil</button>
    </div>`;
}

export async function doExport() {
  const data = await exportProfile(state.user.id);
  const slug = state.user.pseudo.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  download(data, `sauvegarde-${slug}-${dayKey()}.json`);
  toast('Sauvegarde exportée.');
}

export async function doImportProfile() {
  const file = await pickFile('.json,application/json');
  if (!file) return;
  try {
    const user = await importProfile(JSON.parse(file.text));
    toast(`Profil « ${user.pseudo} » restauré.`);
    await enter(user.id);
  } catch (e) {
    toast(e.message || 'Fichier illisible.', 4000);
  }
}
