/* ==========================================================
   router.js — traduit le hash de l'URL en écran affiché.
   Point de rencontre entre toutes les vues : c'est normal et
   attendu qu'il les importe toutes.
   ========================================================== */

import { state, $, $$ } from './state.js';
import { stopSpeaking } from './lang.js';
import { renderGate } from './views/gate.js';
import { viewLibrary, viewNewText, viewReader } from './views/library.js';
import { viewReview } from './views/review.js';
import { viewWords } from './views/words.js';
import { viewProfile } from './views/profile.js';
import { viewCatalog } from './views/catalog.js';

export function route() {
  if (!state.user) return renderGate();
  const h = location.hash || '#/library';
  const [, path, arg] = h.split('/');
  // Quitter le lecteur coupe la lecture à voix haute.
  if (state.listening) { stopSpeaking(); state.listening = false; }
  $$('.tab').forEach(t => t.removeAttribute('aria-current'));
  const tab = $(`.tab[data-tab="${path === 'catalog' ? 'library' : path}"]`);
  if (tab) tab.setAttribute('aria-current', 'page');
  $('#view').scrollTo?.(0, 0);
  window.scrollTo(0, 0);

  if (path === 'library') return viewLibrary();
  if (path === 'new-text') return viewNewText();
  if (path === 'read') return viewReader(arg);
  if (path === 'catalog') return viewCatalog();
  if (path === 'review') return viewReview();
  if (path === 'words') return viewWords();
  if (path === 'profile') return viewProfile();
  location.hash = '#/library';
}

window.addEventListener('hashchange', route);
