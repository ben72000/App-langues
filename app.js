/* ==========================================================
   app.js — point de composition : démarrage de l'application
   et délégation globale des événements (clics, saisies).
   C'est le seul fichier qui a besoin de connaître un peu tout
   le monde ; chaque écran, lui, ne connaît que ce dont il a
   vraiment besoin. Voir README.md pour la carte des dépendances.
   ========================================================== */

import * as db from './db.js';
import { speak } from './lang.js';
import { state, $ } from './state.js';
import { enter, paintTopbar } from './session.js';
import { route } from './router.js';

import { renderGate, renderNewProfile, createProfile } from './views/gate.js';
import { openWord, closeSheet, saveWord, togglePronunciation } from './views/word-sheet.js';
import { saveText, importFileFlow } from './views/library.js';
import { paintCard, grade } from './views/review.js';
import { importCsvFlow, runImport } from './views/words.js';
import { doExport, doImportProfile } from './views/profile.js';
import { openCatalogText } from './views/catalog.js';
import { answerQuiz, markRead, toggleListen } from './views/reader-extras.js';
import { runFixes } from './fixes.js';

/* ---------------- Événements ---------------- */

document.addEventListener('click', async (e) => {
  const slot = e.target.closest('[data-user]');
  if (slot) return enter(slot.dataset.user);

  const word = e.target.closest('.w');
  if (word) {
    // Le relâchement d'une sélection multi-mots produit aussi un clic :
    // on l'ignore, sinon la fiche du mot sous le doigt écraserait
    // celle de l'expression qui vient d'être sélectionnée.
    if (state.suppressWordClick) return;
    return openWord(word.dataset.w, word.dataset.at);
  }

  const cat = e.target.closest('[data-catalog]');
  if (cat) return openCatalogText(cat.dataset.catalog);

  const quiz = e.target.closest('[data-quiz]');
  if (quiz) return answerQuiz(+quiz.dataset.quiz, +quiz.dataset.opt);

  const openText = e.target.closest('[data-open-text]');
  if (openText) { location.hash = '#/read/' + openText.dataset.openText; return; }

  const size = e.target.closest('[data-size]');
  if (size) {
    state.readerSize = Math.min(28, Math.max(15, state.readerSize + (+size.dataset.size)));
    $('#reader').style.fontSize = state.readerSize + 'px';
    return;
  }

  const g = e.target.closest('[data-g]');
  if (g) return grade(+g.dataset.g);

  const wid = e.target.closest('[data-word-id]');
  if (wid) {
    const v = await db.get('vocab', wid.dataset.wordId);
    state.text = null;
    return openWord(v.form, 0);
  }

  const a = e.target.closest('[data-action]')?.dataset.action;
  if (!a) return;

  switch (a) {
    case 'new-profile':     return renderNewProfile();
    case 'create-profile':  return createProfile();
    case 'back-gate':       state.user = null; return renderGate();
    case 'restore-backup':  return doImportProfile();
    case 'switch-profile':  state.user = null; await db.meta('currentUser', null); return renderGate();
    case 'new-text':        location.hash = '#/new-text'; return;
    case 'save-text':       return saveText();
    case 'cancel':          location.hash = location.hash === '#/new-text' ? '#/library' : '#/words'; route(); return;
    case 'back-library':    location.hash = '#/library'; return;
    case 'open-catalog':    location.hash = '#/catalog'; return;
    case 'listen':          return toggleListen();
    case 'mark-read':       return markRead();
    case 'close-sheet':     return closeSheet();
    case 'reveal':
      if (state.session && !state.session.revealed) { state.session.revealed = true; paintCard(); }
      return;
    case 'speak': {
      const el = e.target.closest('[data-text]');
      speak(el.dataset.text, state.user.target, state.user.ttsRate);
      return;
    }
    case 'learn':  { const b = e.target.closest('[data-action]'); return saveWord(b.dataset.word, b.dataset.lemma, 'learning'); }
    case 'know':   { const b = e.target.closest('[data-action]'); return saveWord(b.dataset.word, b.dataset.lemma, 'known'); }
    case 'ignore': { const b = e.target.closest('[data-action]'); return saveWord(b.dataset.word, b.dataset.lemma, 'ignored'); }
    case 'practice-pronounce': {
      const b = e.target.closest('[data-action]');
      return togglePronunciation(b.dataset.text, b.dataset.lang);
    }
    case 'import-file':     return importFileFlow();
    case 'import-csv':      return importCsvFlow();
    case 'run-import':      return runImport();
    case 'export':          return doExport();
    case 'import-profile':  return doImportProfile();
  }
});

// Le lecteur signale une sélection multi-mots par un événement plutôt que
// d'appeler openWord() lui-même : ça évite que library.js et word-sheet.js
// s'importent mutuellement.
document.addEventListener('reader:select', (e) => {
  openWord(e.detail.text, e.detail.at);
});

document.addEventListener('input', async (e) => {
  if (e.target.id === 'tts-rate') {
    state.user.ttsRate = +e.target.value;
    $('#rate-v').textContent = e.target.value;
    await db.put('users', state.user);
  }
  if (e.target.id === 'groq-key') {
    clearTimeout(state.groqKeyTimer);
    const val = e.target.value.trim();
    state.groqKeyTimer = setTimeout(async () => {
      state.user.groqApiKey = val;
      await db.put('users', state.user);
    }, 500);
  }
});

/* ---------------- Démarrage ---------------- */

(async function boot() {
  await db.open();
  await runFixes();
  const uid = await db.meta('currentUser');
  const user = uid ? await db.get('users', uid) : null;
  if (user) {
    state.user = user;
    $('#gate').hidden = true;
    $('#shell').hidden = false;
    paintTopbar();
    if (!location.hash) location.hash = '#/library';
    route();
  } else {
    renderGate();
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
