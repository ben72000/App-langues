# Ударе́ние

Application personnelle d'apprentissage du russe, de l'ukrainien et du français.
Hors ligne d'abord, multi-profils, sans compte, sans serveur, sans dépendance.

**Phase 1 livrée.** Profils indépendants, bibliothèque de textes, lecteur immersif
avec toucher-pour-traduire, lemmatisation hors ligne, ordonnanceur FSRS,
import de listes CSV, sauvegarde et restauration JSON, synthèse vocale native.

---

## Lancer en local

Les modules ES et le service worker exigent un vrai serveur : ouvrir
`index.html` par double-clic ne marchera pas.

```bash
cd app-langues
python3 -m http.server 8080
# puis http://localhost:8080
```

## Déployer sur GitHub Pages

```bash
git init
git add .
git commit -m "Phase 1 : profils, lecteur, FSRS, import"
git branch -M main
git remote add origin https://github.com/<utilisateur>/<depot>.git
git push -u origin main
```

Dans le dépôt : **Settings → Pages → Source : Deploy from a branch → main / (root)**.
L'application est servie en HTTPS, donc installable comme PWA. Sur Android :
menu Chrome → *Ajouter à l'écran d'accueil*. Sur iOS : Partager → *Sur l'écran d'accueil*.
Aucune compilation, aucun `npm install`, aucune clé d'API.

---

## Architecture

```
index.html          coquille : porte d'entrée, onglets, feuille inférieure
style.css           direction visuelle (voir « Signature » plus bas)
sw.js               service worker, cache d'abord — démarre en mode avion
app.webmanifest     installation sur l'écran d'accueil
js/db.js            IndexedDB, migrations versionnées
js/fsrs.js          ordonnanceur FSRS-5, sans dépendance
js/lang.js          découpage, accents toniques, lemmatisation, voix
js/io.js            import CSV, export/import de profil
js/app.js           routeur et vues
data/dict-*.json    dictionnaires embarqués (échantillons)
```

### Stockage

Un seul IndexedDB, huit magasins : `meta`, `users`, `texts`, `vocab`,
`contexts`, `reviews`, `grammar`, `notions`. Chaque ligne porte un `userId` :
la séparation des profils est totale, y compris à l'export.

`grammar` et `notions` sont vides pour l'instant — créés dès la v1 pour que
la phase 2 n'impose pas de migration.

Le magasin **`reviews` est un journal complet**, pas un état courant. C'est ce
qui permettra plus tard de ré-optimiser les paramètres FSRS sur ton propre
historique. Un état courant seul ne se rejoue pas.

### Ordonnancement

FSRS-5 plutôt que SM-2. SM-2 date de 1987 et ne modélise pas la stabilité
mnésique ; FSRS est l'algorithme retenu par Anki depuis la v23.10 et réduit la
charge de révision à rétention égale. Implémentation autonome dans `js/fsrs.js`,
19 paramètres par défaut, rétention cible 0,9.

Pour passer à la bibliothèque officielle `ts-fsrs`, seuls `schedule()` et
`preview()` sont à réimplémenter — rien d'autre dans l'application ne connaît
l'algorithme.

Un échec ne repousse pas la carte à demain : elle revient en fin de session.

### Signature visuelle

L'accent tonique (´) — le diacritique que portent les textes russes et
ukrainiens pour apprenants. Il sert de marque, et les mots en cours
d'acquisition le portent dans le lecteur au lieu d'un soulignement.
C'est aussi le caractère que `stripStress()` doit retirer avant toute
recherche au dictionnaire et avant tout envoi au moteur vocal, sinon la voix
bafouille sur за́мок.

---

## Dictionnaires

`data/dict-<lang>.json` :

```json
{
  "lang": "ru",
  "lemmas": { "собака": { "t": "chien", "g": "nom, féminin" } },
  "forms":  { "собакою": "собака", "собаки": "собака" }
}
```

`forms` est la table forme fléchie → lemme. C'est elle qui rend le
toucher-pour-traduire utilisable en russe et en ukrainien : sans elle,
`собакою` ne renvoie rien.

Les fichiers livrés sont des **échantillons de démonstration** (une vingtaine de
lemmes par langue). Pour les remplacer :

| Langue | Source libre | Remarque |
|---|---|---|
| Russe | OpenRussian, Wiktionnaire | formes fléchies fournies |
| Ukrainien | VESUM / `dict_uk` (Andriy Rysin) | la référence morphologique libre |
| Français | Lexique383, Wiktionnaire | flexion plus légère |

**Plafonne aux lemmes les plus fréquents** — de l'ordre de 30 000. VESUM complet
représente plusieurs millions de formes : intenable dans un seul JSON chargé en
mémoire sur téléphone. Si tu veux aller au-delà, découpe `forms` par première
lettre en fichiers séparés et charge à la demande ; `loadDict()` est déjà le
seul point d'entrée à modifier.

---

## Import de listes

Onglet **Mots → Importer une liste**. CSV, TSV ou TXT, séparateur détecté
automatiquement, guillemets gérés. L'écran demande quelle colonne contient le
mot et quelle colonne la traduction. Les doublons (même lemme normalisé) sont
ignorés, pas dupliqués. Chaque mot importé entre directement dans la file FSRS.

## Sauvegarde

Onglet **Profil → Exporter ma sauvegarde** : un JSON contenant le profil, les
textes, les mots, les contextes et le journal de révisions. La restauration ne
remplace jamais un profil existant — en cas de collision d'identifiants, elle
crée un profil « (restauré) ».

C'est le prix du tout-local : **sans export récent, un téléphone perdu emporte
la progression.** Un rappel mensuel dans le calendrier est un bon réflexe.

---

## Limites assumées

- **Voix manquantes.** `speechSynthesis` s'appuie sur le moteur du système.
  Si le pack russe ou ukrainien n'est pas installé, il n'y a pas de son.
  L'application le détecte et le dit, elle ne peut pas l'installer.
- **iOS.** Le stockage d'un site non installé peut être purgé après plusieurs
  semaines d'inactivité. Installer la PWA sur l'écran d'accueil protège les
  données. Exporter régulièrement reste la vraie garantie.
- **Lemmatisation par table.** Une table de formes ne désambiguïse pas :
  `стали` renvoie un seul lemme, pas le bon selon le contexte. Un vrai
  analyseur morphologique est hors de portée du tout-hors-ligne.
- **Pas de synchronisation.** Deux appareils = deux bases. L'export JSON est
  le seul pont.

## Phase 2 — ce que la base attend déjà

- Analyse grammaticale d'une phrase sélectionnée (appel API, réponse JSON
  stricte, mise en cache locale) → magasins `grammar` et `notions`.
- Exercices à trous mêlés aux cartes de vocabulaire dans la même session.
  Prévoir un **tableau de réponses acceptables**, pas une chaîne unique :
  une seule réponse attendue produit des faux négatifs constants sur des
  langues à ordre libre et à aspect verbal.
- Générateur de textes à partir des mots en cours d'acquisition.
- Import EPUB et PDF.

## Licence

Usage personnel. Les dictionnaires que tu ajouteras gardent la licence de leur
source — VESUM et OpenRussian ont chacun la leur, à vérifier avant toute
redistribution du dépôt.
