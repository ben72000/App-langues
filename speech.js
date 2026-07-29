/* ==========================================================
   speech.js — pratique de la prononciation : enregistrement
   micro, puis transcription soit locale (Whisper dans le
   navigateur via transformers.js), soit cloud (Groq, si
   l'utilisateur a fourni sa propre clé — voir profile.js).
   ========================================================== */

/** Demande l'accès au micro. Déclenche l'invite système la première fois. */
export function requestMic() {
  if (!navigator.mediaDevices?.getUserMedia) {
    return Promise.reject(new Error('Micro non disponible sur ce navigateur.'));
  }
  return navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
}

/** Démarre un enregistrement sur un flux micro déjà ouvert. */
export function startRecording(stream) {
  const mime = window.MediaRecorder?.isTypeSupported?.('audio/mp4') ? 'audio/mp4' : '';
  const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }));
  });
  recorder.start();
  return {
    stop() {
      recorder.stop();
      stream.getTracks().forEach(t => t.stop());
      return done;
    },
  };
}

/* ---------------- Transcription locale (Whisper, dans le navigateur) ----------------
   Le modèle (~150 Mo) se télécharge une fois, à la première pratique,
   puis reste en cache dans le navigateur — plus jamais de connexion
   nécessaire ensuite. Accéléré par WebGPU si disponible (iOS 26+),
   sinon calcul CPU (WASM), plus lent mais fonctionnel.
*/
const TRANSFORMERS_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.2.0';
const WHISPER_MODEL = 'Xenova/whisper-base';
const WHISPER_LANG_NAMES = { fr: 'french', ru: 'russian', uk: 'ukrainian' };

let _whisperPipeline = null;
async function ensureWhisper() {
  if (_whisperPipeline) return _whisperPipeline;
  let pipeline;
  try {
    ({ pipeline } = await import(TRANSFORMERS_URL));
  } catch {
    throw new Error('Connexion nécessaire pour activer la reconnaissance vocale (une seule fois).');
  }
  try {
    _whisperPipeline = await pipeline('automatic-speech-recognition', WHISPER_MODEL, { device: 'webgpu' });
  } catch {
    // Repli CPU si WebGPU indisponible ou instable sur cet appareil.
    _whisperPipeline = await pipeline('automatic-speech-recognition', WHISPER_MODEL);
  }
  return _whisperPipeline;
}

/** Décode un blob audio en Float32Array mono 16 kHz — le format que Whisper attend. */
async function decodeTo16kMono(blob) {
  const buf = await blob.arrayBuffer();
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx({ sampleRate: 16000 });
  try {
    const audioBuffer = await ctx.decodeAudioData(buf);
    return audioBuffer.getChannelData(0);
  } finally {
    ctx.close();
  }
}

/** Transcrit un enregistrement dans la langue donnée ('fr'|'ru'|'uk'), avec le modèle local. */
export async function transcribeRecording(blob, lang) {
  const audio = await decodeTo16kMono(blob);
  if (audio.length < 1600) throw new Error('Rien entendu — réessaie.');
  const asr = await ensureWhisper();
  const language = WHISPER_LANG_NAMES[lang] || lang;
  const out = await asr(audio, { language, task: 'transcribe' });
  return (out.text || '').trim();
}

/* ---------------- Transcription cloud (Groq, Whisper Large v3 Turbo) ----------------
   Optionnel, seulement si l'utilisateur fournit sa propre clé API.
   Sensiblement plus précis que le modèle local. En cas d'échec (pas
   de réseau, clé invalide, quota dépassé), l'appelant doit prévoir
   un repli sur transcribeRecording() — voir views/word-sheet.js.
*/
const GROQ_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const GROQ_MODEL = 'whisper-large-v3-turbo';

export async function transcribeCloud(blob, lang, apiKey) {
  const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('webm') ? 'webm' : 'wav';
  const form = new FormData();
  form.append('file', blob, `audio.${ext}`);
  form.append('model', GROQ_MODEL);
  form.append('language', lang);
  form.append('response_format', 'json');

  const res = await fetch(GROQ_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
  if (!res.ok) throw new Error(`Groq a refusé la requête (code ${res.status}).`);
  const data = await res.json();
  return (data.text || '').trim();
}
