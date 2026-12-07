/* ==========================================================
   fixes.js — réparations de données déjà enregistrées, lancées
   au démarrage. Chaque réparation est idempotente : la relancer
   ne change rien à des données déjà réparées, donc elle couvre
   aussi une vieille sauvegarde restaurée plus tard.

   Ne pas confondre avec db.js/migrate(), qui gère la STRUCTURE
   de la base (magasins, index). Ici on corrige des VALEURS.
   ========================================================== */

import * as db from './db.js';
import { tokenize, normalize, normalizePhrase } from './lang.js';

/* ---------- Fix 1 : clés de mots abîmées par l'ancien stripStress ----------
   Jusqu'en décembre 2026, stripStress() retirait TOUS les signes
   combinants : й devenait и, ї devenait і, et le français perdait
   ses accents. Les mots enregistrés depuis le lecteur ou par import
   CSV ont donc des clés (`lemma`) du type « большои ». On les
   recalcule depuis la forme d'origine (`form`), conservée intacte.
   Seules les clés qui étaient exactement le produit de l'ancienne
   fonction sont touchées : un lemme issu du dictionnaire n'a jamais
   pu contenir й (il n'était jamais trouvé), il reste tel quel.
   L'ancienne fonction est figée ici, volontairement recopiée. */

function oldNormalize(word, lang) {
  let w = word.normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC')
    .toLowerCase().replace(/[’ʼ`]/g, "'");
  if (lang === 'ru') w = w.replace(/ё/g, 'е');
  return w.replace(/\s+/g, ' ').trim();
}
const oldPhrase = (text, lang) =>
  tokenize(text).filter(t => t.w).map(t => oldNormalize(t.t, lang)).join(' ');

async function fixStrippedKeys() {
  const users = await db.all('users');
  const changed = [];
  for (const u of users) {
    const rows = await db.byIndex('vocab', 'byUser', u.id);
    const taken = new Set(rows.map(r => r.lemma));
    for (const r of rows) {
      if (!r.form) continue;
      const lang = r.lang || u.target;
      let next = null;
      if (r.lemma === oldPhrase(r.form, lang)) next = normalizePhrase(r.form, lang);
      else if (r.lemma === oldNormalize(r.form, lang)) next = normalize(r.form, lang);
      if (!next || next === r.lemma || taken.has(next)) continue;
      taken.add(next);
      changed.push({ ...r, lemma: next });
    }
  }
  if (changed.length) await db.putMany('vocab', changed);
  return changed.length;
}

export async function runFixes() {
  try {
    await fixStrippedKeys();
  } catch (e) {
    // Une réparation ratée ne doit jamais empêcher l'app de démarrer.
    console.warn('runFixes', e);
  }
}
