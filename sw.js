/* Service worker : coquille applicative en cache, réseau inutile. */
const CACHE = 'app-langues-v3';
const SHELL = [
  './', './index.html', './style.css', './app.webmanifest',
  './js/app.js', './js/db.js', './js/fsrs.js', './js/lang.js',
  './js/backup.js', './js/files.js', './js/speech.js',
  './js/state.js', './js/session.js', './js/router.js',
  './js/catalog.js', './js/fixes.js',
  './js/views/gate.js', './js/views/word-sheet.js', './js/views/library.js',
  './js/views/review.js', './js/views/words.js', './js/views/profile.js',
  './js/views/catalog.js', './js/views/reader-extras.js',
  './data/dict-ru.json', './data/dict-uk.json', './data/dict-fr.json',
  './data/texts-ru.json',
  './icons/icon.svg',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Cache d'abord : l'application doit démarrer en mode avion.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match('./index.html')))
  );
});
