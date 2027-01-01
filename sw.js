// NoobMAIN Slush Runner – Offline-Unterstützung
const CACHE = 'slush-runner-v27';
const SHELL = ['./', 'index.html', 'app.js', 'sim.js', 'config.js', 'manifest.json', 'title.jpg', 'logo.jpg', 'game-logo.png', 'slush-dog.png', 'slush-rig.json', 'park-path.webp', 'music-happy.mp3', 'music-edm.mp3', 'music-dark.mp3', 'park-grass.webp',
  'vendor/three.module.min.js', 'vendor/supabase.js', 'vendor/fredoka-500.woff2', 'vendor/fredoka-600.woff2', 'vendor/fredoka-700.woff2', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // Supabase nicht cachen
  // Erst Netz (immer neueste Version), bei Offline aus dem Cache
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
