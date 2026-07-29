/* ==========================================================
   fsrs.js — Free Spaced Repetition Scheduler, variante FSRS-5.
   Implémentation autonome (aucune dépendance, aucun build).

   Pourquoi pas SM-2 : SM-2 date de 1987 et ne modélise pas la
   stabilité mnésique. FSRS est l'algorithme retenu par Anki
   depuis la v23.10 et réduit la charge de révision à rétention
   égale.

   Remplaçable par la bibliothèque officielle `ts-fsrs` : ce
   fichier n'expose que schedule() et retrievability().
   ========================================================== */

// Paramètres par défaut FSRS-5. Ils pourront être ré-optimisés
// sur le journal `reviews` une fois quelques centaines de
// révisions accumulées.
export const DEFAULT_W = [
  0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046,
  1.54575, 0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315,
  2.9898, 0.51655, 0.6621,
];

const DECAY = -0.5;
const FACTOR = Math.pow(0.9, 1 / DECAY) - 1; // 19/81
const MIN_S = 0.01;
const MAX_S = 36500;
const MAX_INTERVAL = 3650; // jours

export const STATE = { NEW: 0, LEARNING: 1, REVIEW: 2, RELEARNING: 3 };
export const RATING = { AGAIN: 1, HARD: 2, GOOD: 3, EASY: 4 };

const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);

/** Probabilité de rappel après `days` jours avec une stabilité `s`. */
export function retrievability(days, s) {
  if (!s || s <= 0) return 0;
  return Math.pow(1 + FACTOR * Math.max(days, 0) / s, DECAY);
}

/** Intervalle en jours pour viser une rétention `target`. */
export function intervalFor(s, target = 0.9) {
  const d = (s / FACTOR) * (Math.pow(target, 1 / DECAY) - 1);
  return clamp(Math.round(d), 1, MAX_INTERVAL);
}

const initStability = (w, g) => clamp(w[g - 1], MIN_S, MAX_S);
const initDifficulty = (w, g) => clamp(w[4] - Math.exp(w[5] * (g - 1)) + 1, 1, 10);

function nextDifficulty(w, d, g) {
  const delta = -w[6] * (g - 3);
  const damped = d + delta * (10 - d) / 9;            // amortissement linéaire (FSRS-5)
  const reverted = w[7] * initDifficulty(w, 4) + (1 - w[7]) * damped; // retour à la moyenne
  return clamp(reverted, 1, 10);
}

function stabilityAfterRecall(w, d, s, r, g) {
  const hard = g === RATING.HARD ? w[15] : 1;
  const easy = g === RATING.EASY ? w[16] : 1;
  const gain = Math.exp(w[8]) * (11 - d) * Math.pow(s, -w[9])
             * (Math.exp(w[10] * (1 - r)) - 1) * hard * easy;
  return clamp(s * (1 + gain), MIN_S, MAX_S);
}

function stabilityAfterLapse(w, d, s, r) {
  const long = w[11] * Math.pow(d, -w[12]) * (Math.pow(s + 1, w[13]) - 1) * Math.exp(w[14] * (1 - r));
  return clamp(Math.min(long, s), MIN_S, MAX_S);
}

// Révision le jour même : la stabilité bouge peu.
function shortTermStability(w, s, g) {
  return clamp(s * Math.exp(w[17] * (g - 3 + w[18])), MIN_S, MAX_S);
}

/**
 * Calcule le prochain état d'une carte.
 * @param {{state:number,stability:number,difficulty:number,due:string,lastReview:string,reps:number,lapses:number}} card
 * @param {1|2|3|4} grade
 * @param {{now?:Date, w?:number[], targetRetention?:number}} opts
 * @returns {{state,stability,difficulty,due,lastReview,reps,lapses,scheduledDays,elapsedDays}}
 */
export function schedule(card, grade, opts = {}) {
  const w = opts.w || DEFAULT_W;
  const target = opts.targetRetention ?? 0.9;
  const now = opts.now || new Date();

  const elapsedMs = card.lastReview ? now - new Date(card.lastReview) : 0;
  const elapsedDays = Math.max(elapsedMs / 86400000, 0);
  const sameDay = card.lastReview && elapsedDays < 1;

  let { state = STATE.NEW, stability = 0, difficulty = 0, reps = 0, lapses = 0 } = card;
  let s, d;

  if (state === STATE.NEW) {
    s = initStability(w, grade);
    d = initDifficulty(w, grade);
    state = grade === RATING.AGAIN ? STATE.LEARNING : STATE.REVIEW;
  } else {
    const r = retrievability(elapsedDays, stability);
    d = nextDifficulty(w, difficulty, grade);
    if (grade === RATING.AGAIN) {
      s = stabilityAfterLapse(w, d, stability, r);
      lapses += 1;
      state = STATE.RELEARNING;
    } else if (sameDay) {
      s = shortTermStability(w, stability, grade);
      state = state === STATE.RELEARNING ? STATE.RELEARNING : STATE.REVIEW;
      if (grade >= RATING.GOOD) state = STATE.REVIEW;
    } else {
      s = stabilityAfterRecall(w, d, stability, r, grade);
      state = STATE.REVIEW;
    }
  }

  reps += 1;

  // Un échec ne renvoie pas la carte à demain : on la revoit dans
  // la session, sinon la boucle d'apprentissage se casse.
  let due, scheduledDays;
  if (grade === RATING.AGAIN) {
    scheduledDays = 0;
    due = new Date(now.getTime() + 5 * 60000);
  } else if (state !== STATE.REVIEW) {
    scheduledDays = 0;
    due = new Date(now.getTime() + 10 * 60000);
  } else {
    scheduledDays = intervalFor(s, target);
    due = new Date(now.getTime() + scheduledDays * 86400000);
  }

  return {
    state,
    stability: s,
    difficulty: d,
    reps,
    lapses,
    scheduledDays,
    elapsedDays: +elapsedDays.toFixed(4),
    lastReview: now.toISOString(),
    due: due.toISOString(),
  };
}

/** Carte neuve, due immédiatement. */
export function newCard(now = new Date()) {
  return {
    state: STATE.NEW, stability: 0, difficulty: 0,
    reps: 0, lapses: 0, lastReview: null, due: now.toISOString(),
  };
}

/** Aperçu des 4 intervalles proposés, pour afficher sous les boutons. */
export function preview(card, opts = {}) {
  const out = {};
  for (const g of [1, 2, 3, 4]) {
    const r = schedule(card, g, opts);
    out[g] = r.scheduledDays;
  }
  return out;
}
