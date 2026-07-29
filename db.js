/* ==========================================================
   db.js — IndexedDB, versionnée dès le premier commit.
   Toute évolution du schéma = un nouveau bloc dans migrate().
   Ne jamais modifier un bloc déjà livré.
   ========================================================== */

export const DB_NAME = 'app-langues';
export const DB_VERSION = 1;

const STORES = {
  meta:     { keyPath: 'k' },
  users:    { keyPath: 'id' },
  texts:    { keyPath: 'id', indexes: [['byUser', 'userId']] },
  vocab:    { keyPath: 'id', indexes: [
                ['byUser', 'userId'],
                ['byUserLemma', ['userId', 'lemma']],
                ['byUserDue', ['userId', 'due']],
              ] },
  contexts: { keyPath: 'id', indexes: [['byVocab', 'vocabId']] },
  // Journal complet des révisions : indispensable pour ré-optimiser
  // les paramètres FSRS plus tard. Un état courant ne suffit pas.
  reviews:  { keyPath: 'id', indexes: [['byUser', 'userId'], ['byVocab', 'vocabId']] },
  // Réservé à la phase 2 (analyse grammaticale). Créé maintenant
  // pour éviter une migration plus tard.
  grammar:  { keyPath: 'id', indexes: [['byUser', 'userId'], ['byUserDue', ['userId', 'due']]] },
  notions:  { keyPath: 'id', indexes: [['byUserLang', ['userId', 'lang']]] },
};

let _db = null;

export function open() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => migrate(req.result, e.oldVersion);
    req.onsuccess = () => { _db = req.result; resolve(_db); };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Base verrouillée par un autre onglet.'));
  });
}

function migrate(db, oldVersion) {
  if (oldVersion < 1) {
    for (const [name, def] of Object.entries(STORES)) {
      const store = db.createObjectStore(name, { keyPath: def.keyPath });
      for (const [idxName, path] of def.indexes || []) store.createIndex(idxName, path);
    }
  }
  // if (oldVersion < 2) { ... }
}

function tx(stores, mode = 'readonly') {
  return open().then(db => db.transaction(stores, mode));
}

function wrap(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function get(store, key) {
  const t = await tx(store);
  return wrap(t.objectStore(store).get(key));
}

export async function all(store) {
  const t = await tx(store);
  return wrap(t.objectStore(store).getAll());
}

export async function byIndex(store, index, query) {
  const t = await tx(store);
  return wrap(t.objectStore(store).index(index).getAll(query));
}

export async function put(store, value) {
  const t = await tx(store, 'readwrite');
  await wrap(t.objectStore(store).put(value));
  return value;
}

export async function putMany(store, values) {
  if (!values.length) return 0;
  const t = await tx(store, 'readwrite');
  const os = t.objectStore(store);
  await Promise.all(values.map(v => wrap(os.put(v))));
  return values.length;
}

export async function remove(store, key) {
  const t = await tx(store, 'readwrite');
  return wrap(t.objectStore(store).delete(key));
}

export async function countIndex(store, index, query) {
  const t = await tx(store);
  return wrap(t.objectStore(store).index(index).count(query));
}

/** Clé/valeur simple : profil actif, préférences globales, version logique. */
export async function meta(k, v) {
  if (v === undefined) {
    const row = await get('meta', k);
    return row ? row.v : undefined;
  }
  return put('meta', { k, v });
}

export function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

export { STORES };
