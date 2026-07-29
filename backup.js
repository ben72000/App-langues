/* ==========================================================
   backup.js — import de listes de vocabulaire (CSV/TSV) et
   sauvegarde/restauration complète d'un profil en JSON.
   ========================================================== */

import * as db from './db.js';
import { newCard } from './fsrs.js';
import { normalize } from './lang.js';

/* ---------------- CSV ---------------- */

/** Devine le séparateur sur les premières lignes. */
export function sniffDelimiter(text) {
  const head = text.split(/\r?\n/).slice(0, 5).join('\n');
  const counts = { '\t': 0, ';': 0, ',': 0, '|': 0 };
  for (const ch of head) if (ch in counts) counts[ch]++;
  const [best, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return n ? best : ',';
}

/** Analyseur CSV complet : gère les guillemets et les retours à la ligne échappés. */
export function parseCSV(text, delimiter) {
  const d = delimiter || sniffDelimiter(text);
  const rows = [];
  let row = [], field = '', quoted = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field === '') { quoted = true; continue; }
    if (c === d) { row.push(field); field = ''; continue; }
    if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
    if (c === '\r') continue;
    field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim() !== '')).map(r => r.map(c => c.trim()));
}

/**
 * Injecte une liste de mots dans le dictionnaire personnel.
 * Les doublons (même lemme normalisé) sont ignorés, pas dupliqués.
 * @returns {{added:number, skipped:number}}
 */
export async function importVocab(rows, { userId, lang, colWord, colTranslation, colNote, hasHeader }) {
  const body = hasHeader ? rows.slice(1) : rows;
  const existing = await db.byIndex('vocab', 'byUser', userId);
  const seen = new Set(existing.map(v => v.lemma));
  const now = new Date();
  const batch = [];
  let skipped = 0;

  for (const r of body) {
    const word = (r[colWord] || '').trim();
    const translation = (r[colTranslation] || '').trim();
    if (!word) { skipped++; continue; }
    const lemma = normalize(word, lang);
    if (seen.has(lemma)) { skipped++; continue; }
    seen.add(lemma);
    batch.push({
      id: db.uid(), userId, lang,
      form: word, lemma,
      translation, grammar: colNote != null ? (r[colNote] || '') : '',
      status: 'learning',
      source: 'import',
      createdAt: now.toISOString(),
      ...newCard(now),
    });
  }
  await db.putMany('vocab', batch);
  return { added: batch.length, skipped };
}

/* ---------------- Sauvegarde du profil ---------------- */

const BACKUP_FORMAT = 1;

export async function exportProfile(userId) {
  const user = await db.get('users', userId);
  const texts = await db.byIndex('texts', 'byUser', userId);
  const vocab = await db.byIndex('vocab', 'byUser', userId);
  const reviews = await db.byIndex('reviews', 'byUser', userId);
  const grammar = await db.byIndex('grammar', 'byUser', userId);
  const vocabIds = new Set(vocab.map(v => v.id));
  const contexts = (await db.all('contexts')).filter(c => vocabIds.has(c.vocabId));

  // La clé API ne quitte jamais cet appareil, même dans une sauvegarde.
  const { groqApiKey, ...userSafe } = user;

  return {
    format: BACKUP_FORMAT,
    app: 'app-langues',
    dbVersion: db.DB_VERSION,
    exportedAt: new Date().toISOString(),
    user: userSafe, texts, vocab, contexts, reviews, grammar,
  };
}

export function download(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Restaure une sauvegarde. Le profil reçoit un nouvel identifiant
 * si un profil de même id existe déjà, pour ne jamais écraser.
 */
export async function importProfile(data) {
  if (!data || data.app !== 'app-langues') throw new Error("Ce fichier n'est pas une sauvegarde de l'application.");
  if (data.format > BACKUP_FORMAT) throw new Error('Sauvegarde créée par une version plus récente.');

  const clash = await db.get('users', data.user.id);
  const map = new Map();
  const uid = clash ? db.uid() : data.user.id;
  const user = { ...data.user, id: uid };
  if (clash) user.pseudo = data.user.pseudo + ' (restauré)';
  await db.put('users', user);

  for (const v of data.vocab || []) {
    const nid = clash ? db.uid() : v.id;
    map.set(v.id, nid);
    await db.put('vocab', { ...v, id: nid, userId: uid });
  }
  const remapText = new Map();
  for (const t of data.texts || []) {
    const nid = clash ? db.uid() : t.id;
    remapText.set(t.id, nid);
    await db.put('texts', { ...t, id: nid, userId: uid });
  }
  for (const c of data.contexts || []) {
    await db.put('contexts', {
      ...c,
      id: clash ? db.uid() : c.id,
      vocabId: map.get(c.vocabId) || c.vocabId,
      textId: remapText.get(c.textId) || c.textId,
    });
  }
  for (const r of data.reviews || []) {
    await db.put('reviews', {
      ...r, id: clash ? db.uid() : r.id, userId: uid,
      vocabId: map.get(r.vocabId) || r.vocabId,
    });
  }
  for (const g of data.grammar || []) {
    await db.put('grammar', { ...g, id: clash ? db.uid() : g.id, userId: uid });
  }
  return user;
}

/** Ouvre un sélecteur de fichier et renvoie le texte. */
export function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => {
      const f = input.files[0];
      if (!f) return resolve(null);
      const fr = new FileReader();
      fr.onload = () => resolve({ name: f.name, text: fr.result });
      fr.readAsText(f, 'utf-8');
    };
    input.click();
  });
}
