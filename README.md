# Ударе́ние

Application personnelle d'apprentissage du russe, de l'ukrainien et du français.
Hors ligne d'abord, multi-profils, sans compte, sans serveur, sans build.

---

## Architecture

Une règle : **chaque fichier a une seule responsabilité, et ne connaît que ce
dont il a réellement besoin.** Aucun outil de compilation, aucun `npm install` :
ce sont des modules ES natifs, que le navigateur charge directement.

```
index.html            coquille : structure de la page, rien d'autre
style.css             direction visuelle
sw.js                 service worker (cache hors ligne)
app.webmanifest       installation sur l'écran d'accueil
build.py              génère dist/index.html (fichier unique déployable)
dist/index.html       PRODUIT GÉNÉRÉ — ne jamais éditer à la main

js/
  state.js            état partagé + utilitaires DOM — AUCUNE dépendance
  db.js               IndexedDB, migrations versionnées
  fsrs.js             algorithme de répétition espacée (pur, testable seul)
  lang.js             découpage, accents toniques, lemmatisation, voix
  session.js          profil actif : entrée, barre du haut, XP, série
  backup.js           import CSV + export/restauration de profil
  files.js            extraction de texte depuis PDF et Word
  speech.js           micro + reconnaissance vocale (locale et Groq)
  router.js           hash de l'URL -> écran
  catalog.js          bibliothèque de textes gradués (data/texts-xx.json)
  fixes.js            réparations de données au démarrage (idempotentes)
  app.js              démarrage + délégation globale des événements
  views/
    gate.js           choix et création de profil
    library.js        liste des textes, ajout, lecteur immersif
    catalog.js        bibliothèque par niveau (A1 → B1)
    reader-extras.js  sous le texte : traduction, grammaire, questions, écoute
    word-sheet.js     fiche mot (partagée) + pratique de prononciation
    review.js         session de révision
    words.js          dictionnaire personnel + import CSV
    profile.js        statistiques, réglages, sauvegarde
```

### Sens des dépendances

Les flèches vont toujours dans le même sens — **jamais de retour en arrière**.
C'est ce qui empêche l'enchevêtrement avec le temps.

```
state.js          (socle, ne dépend de rien)
   ↑
db.js  fsrs.js  lang.js          (briques métier, indépendantes entre elles)
   ↑
session.js  backup.js  files.js  speech.js     (services)
   ↑
views/*.js                        (écrans)
   ↑
router.js                         (assemble les écrans)
   ↑
app.js                            (démarre tout, câble les événements)
```

Trois points volontaires, à ne pas « corriger » par mégarde :

- **`session.js` ne importe pas `router.js`.** Il déclenche un événement
  `hashchange` à la place. Sans ça, les deux fichiers s'importeraient
  mutuellement (boucle infinie au chargement).
- **`app.js` est le seul à tout connaître.** C'est son rôle : câbler les
  clics aux bonnes fonctions. Les écrans, eux, s'ignorent les uns les autres.
- **`library.js` n'importe pas `word-sheet.js`.** Le lecteur signale une
  sélection multi-mots par un événement `reader:select`, que `app.js`
  intercepte. Sans ça, les deux fichiers s'importeraient mutuellement
  (`word-sheet.js` importe déjà `viewReader`).

### Où ajouter quoi

| Je veux ajouter…                     | Je touche…                                  |
|--------------------------------------|---------------------------------------------|
| un nouvel écran                      | `views/mon-ecran.js` + une ligne dans `router.js` + un onglet dans `index.html` |
| un bouton dans un écran existant     | le fichier de cet écran + un `case` dans `app.js` |
| un nouveau champ stocké              | `db.js` (nouveau bloc dans `migrate()`, **sans jamais modifier un bloc livré**) |
| une nouvelle source de fichiers      | `files.js`                                  |
| changer l'algorithme de révision     | `fsrs.js` uniquement — rien d'autre ne le connaît |
| une nouvelle langue                  | `lang.js` (`LANGS`) + `data/dict-xx.json`   |
| un texte à la bibliothèque           | `data/texts-xx.json` (format en tête de `catalog.js`) + ses mots dans `data/dict-xx.json` |
| réparer des données déjà enregistrées | `fixes.js` (une fonction idempotente de plus) |
| un geste dans le lecteur             | `views/library.js` (`attachSelection()`)    |

Si un ajout t'oblige à modifier cinq fichiers, c'est le signe que la
frontière est mal placée : mieux vaut repenser le découpage que forcer.

---

## Lancer en local

Les modules ES et le service worker exigent un vrai serveur : ouvrir
`index.html` par double-clic ne marchera pas.

```bash
cd app-langues
python3 -m http.server 8080
# puis http://localhost:8080
```

## Déployer

Deux façons, selon les contraintes du moment.

### A. Fichier unique (déploiement depuis un iPhone)

```bash
python3 build.py      # produit dist/index.html
```

`dist/index.html` est autonome : HTML, CSS, modules et dictionnaires réunis,
aucun fichier à côté. Il se colle en une fois dans `index.html` sur github.com.
C'est la voie à prendre quand on ne dispose que d'un téléphone — Safari aplatit
les sous-dossiers au glisser-déposer, donc envoyer `js/` par ce biais échoue
silencieusement (l'app s'ouvre sur un écran vide, tous les modules en 404).

**`dist/` est un produit, pas une source.** Ne jamais l'éditer à la main : il
est écrasé au prochain `build.py`. Toute correction se fait dans `js/`.

### B. Dépôt modulaire (déploiement normal)

Publier le dossier tel quel sur GitHub Pages (**Settings → Pages → main / root**).
Aucune compilation : ce que tu vois est ce qui tourne, et une correction ne
touche qu'un fichier de 80 lignes. C'est la meilleure option dès qu'un
ordinateur ou une app Git est disponible, même ponctuellement.

Pour créer l'arborescence à la main sur github.com : **Add file → Create new
file**, puis taper le chemin complet dans le champ du nom — écrire
`js/views/gate.js` crée les dossiers automatiquement.

### Le générateur

`build.py` résout les dépendances entre modules, les ordonne, réécrit les
`import`/`export` et embarque les dictionnaires. Il **s'arrête avec une erreur
explicite** en cas de dépendance circulaire ou si `loadDict()` devient
introuvable — mieux vaut un échec bruyant qu'un fichier silencieusement cassé.

---

## Stockage

Un seul IndexedDB, huit magasins : `meta`, `users`, `texts`, `vocab`,
`contexts`, `reviews`, `grammar`, `notions`. Chaque ligne porte un `userId` :
la séparation des profils est totale, y compris à l'export.

`grammar` et `notions` sont vides pour l'instant — créés dès la v1 pour que
la phase 2 n'impose pas de migration.

Le magasin **`reviews` est un journal complet**, pas un état courant. C'est ce
qui permettra plus tard de ré-optimiser les paramètres FSRS sur ton propre
historique. Un état courant seul ne se rejoue pas.

## Ordonnancement

FSRS-5 plutôt que SM-2 (1987, ne modélise pas la stabilité mnésique). FSRS est
l'algorithme retenu par Anki depuis la v23.10. Implémentation autonome dans
`fsrs.js`, 19 paramètres par défaut, rétention cible 0,9. Pour passer à la
bibliothèque officielle `ts-fsrs`, seuls `schedule()` et `preview()` sont à
réimplémenter — rien d'autre dans l'application ne connaît l'algorithme.

Un échec ne repousse pas la carte à demain : elle revient en fin de session.

## Mots et expressions

Un simple toucher enregistre un mot. **Appui long puis glissement** sélectionne
une suite de mots et l'enregistre comme une seule entrée — indispensable pour
les tournures figées (`у меня есть`, `il y a`), qu'apprendre mot à mot ne sert
à rien.

La clé d'une entrée est produite par `normalizePhrase()` : uniquement les mots,
normalisés, séparés d'une espace. La ponctuation disparaît, donc `« читаю
книгу, »` et `« читаю книгу »` sont bien la même entrée. À l'ouverture d'un
texte, le lecteur re-repère les expressions connues en comparant des suites de
mots (les plus longues d'abord), et les souligne d'un trait continu — le tic
d'accent tonique est réservé aux mots isolés.

## Prononciation

Deux moteurs, choisis automatiquement :

1. **Groq** (Whisper Large v3 Turbo) si une clé API est renseignée dans Profil.
   Nettement plus précis. Gratuit jusqu'à 2 000 requêtes/jour.
2. **Modèle local** (Whisper base via transformers.js) sinon, ou si Groq échoue.
   Se télécharge une fois (~150 Mo), puis fonctionne hors ligne.

La clé API **ne quitte jamais l'appareil** : elle vit dans IndexedDB, n'est pas
dans le code publié sur GitHub, et `exportProfile()` la retire explicitement des
sauvegardes. Ne jamais écrire de clé en dur dans un fichier du dépôt.

## Dictionnaires

`data/dict-<lang>.json` :

```json
{
  "lang": "ru",
  "lemmas": { "собака": { "t": "chien", "g": "nom, féminin" } },
  "forms":  { "собакою": "собака", "собаки": "собака" }
}
```

`forms` est la table forme fléchie → lemme : sans elle, `собакою` ne renvoie
rien. Les fichiers livrés sont des **échantillons** (~20 lemmes par langue).

| Langue | Source libre | Remarque |
|---|---|---|
| Russe | OpenRussian, Wiktionnaire | formes fléchies fournies |
| Ukrainien | VESUM / `dict_uk` (Andriy Rysin) | référence morphologique libre |
| Français | Lexique383, Wiktionnaire | flexion plus légère |

Plafonner aux ~30 000 lemmes les plus fréquents. Au-delà, découper `forms` par
première lettre et charger à la demande : `loadDict()` dans `lang.js` est le
seul point à modifier.

---

## Limites assumées

- **Voix manquantes.** `speechSynthesis` s'appuie sur le moteur du système.
  Si le pack russe ou ukrainien n'est pas installé, il n'y a pas de son.
  L'application le détecte et le dit, elle ne peut pas l'installer.
- **iOS.** Le stockage d'un site non installé peut être purgé après plusieurs
  semaines d'inactivité. Installer la PWA sur l'écran d'accueil protège les
  données. Exporter régulièrement reste la vraie garantie.
- **Lemmatisation par table.** Une table de formes ne désambiguïse pas :
  `стали` renvoie un seul lemme, pas le bon selon le contexte.
- **Pas de synchronisation.** Deux appareils = deux bases. L'export JSON est
  le seul pont.
- **Rien ne tourne en arrière-plan.** Safari suspend l'exécution dès que
  l'onglet n'est plus actif. Toute reconnaissance vocale exige l'app ouverte.

## Suite

- Analyse grammaticale d'une phrase sélectionnée → magasins `grammar` / `notions`.
  Prévoir un **tableau de réponses acceptables**, pas une chaîne unique : une
  seule réponse attendue produit des faux négatifs constants sur des langues à
  ordre libre et à aspect verbal.
- Exercices de grammaire mêlés aux cartes de vocabulaire dans la même session.
- Générateur de textes à partir des mots en cours d'acquisition.

## Licence

Usage personnel. Les dictionnaires ajoutés gardent la licence de leur source —
VESUM et OpenRussian ont chacun la leur, à vérifier avant toute redistribution.

## Bibliothèque de textes

`data/texts-ru.json` : 10 textes originaux écrits pour l'app (A1 → B1), qui
suivent Pierre, un Lyonnais installé à Saint-Pétersbourg. Chaque texte porte
ses accents toniques, une traduction paragraphe par paragraphe, des notes de
grammaire et trois questions de compréhension. Tous leurs mots sont dans
`data/dict-ru.json` (415 entrées, avec la vedette accentuée dans `a`).

Un texte n'entre dans le profil qu'à sa première ouverture. Ensuite, le
contenu du catalogue fait foi : une correction livrée avec une mise à jour
remplace l'ancienne version dans le profil (les mots déjà enregistrés gardent
leur phrase, rien ne casse). Les réponses aux questions et la date de lecture
sont stockées sur le texte du profil, donc incluses dans les sauvegardes.

L'écoute du texte entier passe par la voix du téléphone, phrase par phrase.

## Accents toniques et clés de recherche

`stripStress()` ne retire **que** l'accent aigu ou grave posé sur une lettre
cyrillique. Ne jamais revenir à la plage U+0300–U+036F : après décomposition
Unicode, й = и + brève et ї = і + tréma. L'ancienne version transformait
« большой » en « большои » — aucun mot avec й n'était trouvé dans le
dictionnaire, la voix les prononçait mal, et le français perdait ses accents.
`fixes.js` recalcule au démarrage les clés de mots enregistrés avec l'ancienne
version.
