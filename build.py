#!/usr/bin/env python3
"""
build.py — assemble les modules de js/ en un seul fichier déployable.

Pourquoi : GitHub Pages sert très bien l'architecture modulaire, mais
l'envoyer depuis un iPhone est peu fiable (Safari aplatit les dossiers
au glisser-déposer). Ce script produit dist/index.html, un fichier
unique et autonome, à coller en une fois.

La source de vérité reste js/ — ne jamais modifier dist/index.html
à la main, il est écrasé à chaque exécution.

Usage :  python3 build.py
"""

import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).parent
JS = ROOT / 'js'
DIST = ROOT / 'dist'

REL_IMPORT = re.compile(r'''^\s*import\s+(.+?)\s+from\s+['"](\.\.?/[^'"]+)['"]\s*;?\s*$''', re.M)


def module_key(path: pathlib.Path) -> str:
    return path.relative_to(JS).as_posix()


def collect():
    return sorted(list(JS.glob('*.js')) + list(JS.glob('*/*.js')))


def parse_imports(text: str, own: pathlib.Path):
    """Renvoie [(clé_module, clause_import, ligne_entière)] pour les imports relatifs."""
    out = []
    for m in REL_IMPORT.finditer(text):
        clause, spec = m.group(1).strip(), m.group(2)
        target = (own.parent / spec).resolve()
        out.append((module_key(target), clause, m.group(0)))
    return out


def exported_names(text: str):
    names = []
    for m in re.finditer(r'^\s*export\s+(?:async\s+)?function\s+([\w$]+)', text, re.M):
        names.append(m.group(1))
    for m in re.finditer(r'^\s*export\s+(?:const|let|var)\s+([\w$]+)', text, re.M):
        names.append(m.group(1))
    for m in re.finditer(r'^\s*export\s*\{([^}]*)\}\s*;?', text, re.M):
        for part in m.group(1).split(','):
            part = part.strip()
            if not part:
                continue
            names.append(part.split(' as ')[-1].strip())
    # dédoublonne en gardant l'ordre
    seen, uniq = set(), []
    for n in names:
        if n not in seen:
            seen.add(n)
            uniq.append(n)
    return uniq


def strip_exports(text: str):
    text = re.sub(r'^(\s*)export\s+(async\s+function)', r'\1\2', text, flags=re.M)
    text = re.sub(r'^(\s*)export\s+(function)', r'\1\2', text, flags=re.M)
    text = re.sub(r'^(\s*)export\s+(const|let|var)\b', r'\1\2', text, flags=re.M)
    text = re.sub(r'^\s*export\s*\{[^}]*\}\s*;?\s*$', '', text, flags=re.M)
    return text


def rewrite_imports(text: str, imports):
    """import {a} from './x.js'  ->  const {a} = __m['x.js'];"""
    for key, clause, whole in imports:
        if clause.startswith('*'):                      # import * as db from ...
            alias = clause.split(' as ')[-1].strip()
            repl = f"const {alias} = __m['{key}'];"
        elif clause.startswith('{'):                    # import { a, b as c } from ...
            inner = clause.strip()[1:-1]
            parts = []
            for p in inner.split(','):
                p = p.strip()
                if not p:
                    continue
                if ' as ' in p:
                    src, dst = [x.strip() for x in p.split(' as ')]
                    parts.append(f'{src}: {dst}')
                else:
                    parts.append(p)
            repl = "const { " + ', '.join(parts) + f" }} = __m['{key}'];"
        else:                                           # import def from ... (non utilisé ici)
            repl = f"const {clause.strip()} = __m['{key}'].default;"
        text = text.replace(whole, repl)
    return text


def toposort(mods):
    """Ordonne les modules pour qu'un module soit défini avant ceux qui l'utilisent."""
    order, state = [], {}

    def visit(key, stack):
        if state.get(key) == 'done':
            return
        if state.get(key) == 'visiting':
            cycle = ' -> '.join(stack + [key])
            sys.exit(f"ERREUR : dépendance circulaire détectée : {cycle}\n"
                     f"Casse le cycle (voir les notes du README) avant de reconstruire.")
        state[key] = 'visiting'
        for dep, _, _ in mods[key]['imports']:
            if dep in mods:
                visit(dep, stack + [key])
        state[key] = 'done'
        order.append(key)

    for key in mods:
        visit(key, [])
    return order


def main():
    files = collect()
    if not files:
        sys.exit('ERREUR : aucun module trouvé dans js/')

    mods = {}
    for f in files:
        text = f.read_text(encoding='utf-8')
        key = module_key(f)
        mods[key] = {
            'path': f,
            'text': text,
            'imports': parse_imports(text, f),
            'exports': exported_names(text),
        }

    order = toposort(mods)

    chunks = []
    for key in order:
        m = mods[key]
        body = rewrite_imports(m['text'], m['imports'])
        body = strip_exports(body)
        ret = '{ ' + ', '.join(m['exports']) + ' }' if m['exports'] else '{}'
        chunks.append(
            f"/* ---------- {key} ---------- */\n"
            f"__m['{key}'] = (function () {{\n{body}\nreturn {ret};\n}})();"
        )

    # Les dictionnaires sont chargés par fetch() dans la version modulaire ;
    # dans le fichier unique on les embarque, il n'y a plus de fichier à aller chercher.
    dicts = {}
    for p in sorted((ROOT / 'data').glob('dict-*.json')):
        lang = p.stem.replace('dict-', '')
        dicts[lang] = json.loads(p.read_text(encoding='utf-8'))
    dicts_js = 'const __DICTS = ' + json.dumps(dicts, ensure_ascii=False) + ';'

    # Même principe pour la bibliothèque de textes gradués.
    catalogs = {}
    for p in sorted((ROOT / 'data').glob('texts-*.json')):
        lang = p.stem.replace('texts-', '')
        catalogs[lang] = json.loads(p.read_text(encoding='utf-8'))
    catalogs_js = 'const __TEXTS = ' + json.dumps(catalogs, ensure_ascii=False) + ';'

    bundle = (
        "const __m = {};\n"
        + dicts_js + "\n"
        + catalogs_js + "\n"
        + "\n\n".join(chunks)
    )

    # loadDict() doit lire les dictionnaires embarqués au lieu de fetch().
    before = bundle
    bundle = re.sub(
        r"async function loadDict\(lang\)\s*\{.*?\n\}",
        "async function loadDict(lang) {\n  return __DICTS[lang] || { lemmas: {}, forms: {} };\n}",
        bundle, count=1, flags=re.S,
    )
    if bundle == before:
        sys.exit("ERREUR : loadDict() introuvable — le bundle chargerait des dictionnaires vides.")

    before = bundle
    bundle = re.sub(
        r"async function loadCatalog\(lang\)\s*\{.*?\n\}",
        "async function loadCatalog(lang) {\n  return __TEXTS[lang] || { texts: [] };\n}",
        bundle, count=1, flags=re.S,
    )
    if bundle == before:
        sys.exit("ERREUR : loadCatalog() introuvable — le bundle n'aurait aucun texte.")

    # Le service worker n'a pas de sens dans un fichier unique déployé seul.
    bundle = re.sub(
        r"\n\s*if \('serviceWorker' in navigator\) \{[^}]*\}[^}]*\}\n",
        "\n",
        bundle,
    )

    html = (ROOT / 'index.html').read_text(encoding='utf-8')
    css = (ROOT / 'style.css').read_text(encoding='utf-8')

    html = html.replace(
        '<link rel="stylesheet" href="style.css">',
        '<style>\n' + css + '\n</style>',
    )
    # Plus de manifeste ni d'icônes externes : fichier unique, rien à côté.
    html = re.sub(r'\s*<link rel="manifest"[^>]*>', '', html)
    html = re.sub(r'\s*<link rel="icon"[^>]*>', '', html)
    html = re.sub(r'\s*<link rel="apple-touch-icon"[^>]*>', '', html)
    html = html.replace(
        '<script type="module" src="js/app.js"></script>',
        '<script>\n' + bundle + '\n</script>',
    )

    DIST.mkdir(exist_ok=True)
    out = DIST / 'index.html'
    out.write_text(html, encoding='utf-8')
    print(f"dist/index.html écrit — {len(html):,} caractères, {len(order)} modules")
    print("ordre d'assemblage :", ' -> '.join(order))


if __name__ == '__main__':
    main()
