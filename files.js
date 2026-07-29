/* ==========================================================
   files.js — import de fichiers PDF et Word (.docx).
   Extraire du texte de ces formats à la main n'a pas de sens ;
   on charge à la demande deux bibliothèques dédiées, uniquement
   quand l'utilisateur importe ce type de fichier. Nécessite une
   connexion la première fois — le fichier lui-même n'est jamais
   envoyé nulle part, seul l'outil de lecture est téléchargé.
   Après quoi tout se passe dans le navigateur.
   ========================================================== */

/** Comme un <input type=file>, mais renvoie les octets bruts. */
export function pickBinaryFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = async () => {
      const f = input.files[0];
      if (!f) return resolve(null);
      resolve({ name: f.name, buffer: await f.arrayBuffer() });
    };
    input.click();
  });
}

const PDFJS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
const PDFJS_WORKER_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
const MAMMOTH_URL = 'https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js';

const _loadedScripts = new Set();
function loadScript(src) {
  if (_loadedScripts.has(src)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => { _loadedScripts.add(src); resolve(); };
    s.onerror = () => reject(new Error(
      "Connexion nécessaire pour lire ce format (impossible de charger l'outil de lecture)."
    ));
    document.head.appendChild(s);
  });
}

let _pdfjsReady = null;
function ensurePdfJs() {
  if (!_pdfjsReady) {
    _pdfjsReady = loadScript(PDFJS_URL).then(() => {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
    });
  }
  return _pdfjsReady;
}

/** Extrait le texte d'un PDF. Renvoie '' si le PDF est scanné (image sans texte). */
export async function extractPdfText(arrayBuffer) {
  await ensurePdfJs();
  const pdf = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const parts = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    parts.push(content.items.map(it => it.str).join(' '));
  }
  return parts.join('\n\n').trim();
}

let _mammothReady = null;
function ensureMammoth() {
  if (!_mammothReady) _mammothReady = loadScript(MAMMOTH_URL);
  return _mammothReady;
}

/** Extrait le texte brut d'un .docx. */
export async function extractDocxText(arrayBuffer) {
  await ensureMammoth();
  const result = await window.mammoth.extractRawText({ arrayBuffer });
  return (result.value || '').trim();
}
