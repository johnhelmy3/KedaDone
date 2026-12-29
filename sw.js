var CACHE_NAME = 'signal-board-v4';
var ASSETS = ['./index.html', './daily.js', './config.js', './sync-core.js', './cloud.js', './cloud-supabase.js', './vendor/supabase.js', './manifest.json', './icon-192.png', './icon-512.png'];

self.addEventListener('install', function(event){
  event.waitUntil(
    caches.open(CACHE_NAME).then(function(cache){ return cache.addAll(ASSETS); })
  );
  self.skipWaiting();
});

self.addEventListener('activate', function(event){
  event.waitUntil(
    caches.keys().then(function(keys){
      return Promise.all(keys.filter(function(k){ return k !== CACHE_NAME; }).map(function(k){ return caches.delete(k); }));
    })
  );
  self.clients.claim();
});

// Network first so a new version of the page shows up on the next load; cache is the offline fallback.
self.addEventListener('fetch', function(event){
  if (event.request.method !== 'GET') return;
  // Only this app's own files. Requests to the account server must never be answered from cache.
  if (new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(event.request).then(function(resp){
      var respClone = resp.clone();
      caches.open(CACHE_NAME).then(function(cache){ cache.put(event.request, respClone); });
      return resp;
    }).catch(function(){ return caches.match(event.request); })
  );
});

// Tapping a reminder notification opens or focuses the app.
self.addEventListener('notificationclick', function(event){
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(list){
      for (var i = 0; i < list.length; i++) { if ('focus' in list[i]) return list[i].focus(); }
      return self.clients.openWindow('./index.html');
    })
  );
});
