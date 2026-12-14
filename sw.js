/* ==========================================================
   SSK-POS PWA — Service Worker professionnel
   Version de cache unique : ssk-pos-v8.2.2
   ----------------------------------------------------------
   - install   : pré-cache de l'application + skipWaiting()
   - activate  : suppression de TOUS les anciens caches + clients.claim()
   - fetch     :
       * navigation / index.html : Network-First (le réseau gagne toujours)
       * CSS / JS / images / icônes : Stale-While-Revalidate
       * sw.js : jamais mis en cache
       * non-GET et chrome-extension : ignorés
       * SSK-*.json / database.db : jamais mis en cache (données LIVE)
       * hors-ligne sans cache : page Offline simple
   - message   : SKIP_WAITING -> skipWaiting()
   ========================================================== */
'use strict';

const CACHE_VERSION = 'ssk-pos-v8.2.2';

const PRECACHE = [
  './',
  './index.html',
  './manifest.json',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
  './icons/favicon-64.png'
];

const APP_SHELL = new URL('./index.html', self.location.href).href;
const ROOT_PATH = new URL('./', self.location.href).pathname;

const OFFLINE_HTML = '<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<title>SSK-POS — hors ligne</title>'
  + '<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;'
  + 'background:#0c0e14;color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:24px}'
  + '.box{max-width:420px;text-align:center}.t{color:#FFD700;font-weight:900;font-size:1.1rem;margin-bottom:10px}'
  + 'p{color:#94a3b8;font-size:.9rem;line-height:1.6}button{margin-top:18px;background:#ff7700;color:#fff;border:0;'
  + 'border-radius:10px;padding:12px 20px;font-weight:900;font-size:.95rem}</style></head>'
  + '<body><div class="box"><div class="t">📱 SSK-POS Mobile</div>'
  + '<p>Connexion indisponible et aucune version en cache.<br>Vérifiez votre réseau puis réessayez.</p>'
  + '<button onclick="location.reload()">Réessayer</button></div></body></html>';

/* ---------- helpers ---------- */
function isSyncOrData(url) {
  // Ne jamais mettre en cache les fichiers de synchronisation ni la base PC.
  return /(?:^|\/)SSK-[^/]*\.json$/i.test(url.pathname)
    || /(?:^|\/)database\.db$/i.test(url.pathname);
}

function isAsset(url) {
  return /\.(?:css|js|mjs|json|webmanifest|png|jpe?g|gif|svg|webp|avif|ico|bmp|woff2?|ttf|otf|eot)$/i.test(url.pathname);
}

function isNavigationRequest(request, url) {
  if (request.mode === 'navigate') return true;
  return url.pathname === ROOT_PATH || /\/index\.html$/i.test(url.pathname);
}

/* ---------- install ---------- */
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    // add() fichier par fichier : un fichier absent ne vide pas tout le cache.
    await Promise.all(PRECACHE.map((url) =>
      cache.add(new Request(url, { cache: 'reload' })).catch(() => {})
    ));
    // Active la nouvelle version sans attendre la fermeture des onglets.
    await self.skipWaiting();
  })());
});

/* ---------- activate ---------- */
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => {
      if (key === CACHE_VERSION) return Promise.resolve(false);
      return caches.delete(key);
    }));
    await self.clients.claim();
  })());
});

/* ---------- message ---------- */
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data && data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

/* ---------- stratégies ---------- */
async function networkFirst(request) {
  const cache = await caches.open(CACHE_VERSION);
  try {
    const response = await fetch(request, { cache: 'no-store' });
    if (response && response.ok) {
      // Conserve la dernière coquille de l'application pour le hors-ligne.
      cache.put(APP_SHELL, response.clone()).catch(() => {});
    }
    return response;
  } catch (error) {
    const cached = (await cache.match(APP_SHELL)) || (await cache.match(request));
    if (cached) return cached;
    return new Response(OFFLINE_HTML, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store'
      }
    });
  }
}

async function staleWhileRevalidate(request, event) {
  const cache = await caches.open(CACHE_VERSION);
  const cached = await cache.match(request);

  const network = fetch(request).then((response) => {
    if (response && (response.ok || response.type === 'opaque')) {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  }).catch(() => null);

  if (cached) {
    // On sert le cache immédiatement et on rafraîchit en arrière-plan.
    event.waitUntil(network.catch(() => {}));
    return cached;
  }

  const fresh = await network;
  if (fresh) return fresh;
  return new Response('', { status: 504, statusText: 'Gateway Timeout' });
}

/* ---------- fetch ---------- */
self.addEventListener('fetch', (event) => {
  const request = event.request;

  // Jamais de cache pour les méthodes non-GET.
  if (request.method !== 'GET') return;

  let url;
  try { url = new URL(request.url); } catch (e) { return; }

  // Extensions de navigateur : hors périmètre.
  if (url.protocol === 'chrome-extension:' ||
      url.protocol === 'moz-extension:' ||
      url.protocol === 'safari-extension:') return;

  // Le Service Worker lui-même n'est jamais mis en cache.
  if (/\/sw\.js$/i.test(url.pathname)) return;

  // Données LIVE (synchronisation PC) : réseau uniquement, jamais de cache.
  if (isSyncOrData(url)) {
    event.respondWith(
      fetch(request).catch(() => new Response('', { status: 503, statusText: 'Service Unavailable' }))
    );
    return;
  }

  // Navigation / index.html : Network-First (le réseau gagne toujours).
  if (isNavigationRequest(request, url)) {
    event.respondWith(networkFirst(request));
    return;
  }

  // Fichiers de l'application (même origine) : Stale-While-Revalidate.
  if (url.origin === self.location.origin && isAsset(url)) {
    event.respondWith(staleWhileRevalidate(request, event));
    return;
  }

  // CDN externes (scripts / styles / images) : cache de secours.
  if (url.origin !== self.location.origin &&
      (request.destination === 'script' || request.destination === 'style' || request.destination === 'image')) {
    event.respondWith(staleWhileRevalidate(request, event));
    return;
  }

  // Tout le reste : comportement réseau par défaut.
});
