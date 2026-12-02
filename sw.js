/* ============================================================
   SOVEREIGNTY PANEL · SW.JS v1.6 (performance + offline)
   ============================================================
   v1.6 (02.12.2026):
     - ФИКС: для css/js больше не применяется cacheMatch с
       ignoreSearch. Раньше precache-запись `./dist/bundle.js` без
       ?v= матчилась на любой новый ?v=, и первая загрузка после
       релиза отдавала старый бандл. Теперь exact-match по полному
       URL, а ignoreSearch остался только для JSON (офлайн-данные).
     - ДОБАВЛЕНА ветка navigation: офлайн-вход отдаёт offline.html
       (precached) вместо ошибки браузера.
     - offline.html в PRECACHE_URLS; новые иконки PWA тоже.

   v1.5 (30.11.2026):
     - CSS/JS собираются в bundle.css / bundle.js (build.ps1),
       поэтому precache прогревает два файла вместо ~40.
     - STATIC_VERSION подставляет build.ps1: 'v7-<hash бандлов>',
       чтобы новый билд обновлял precache.
     - cacheMatch(): промах по точному URL повторяется без query —
       precache без ?v= и офлайн-JSON при новом ?t=.

   v1.4 (07.11.2026):
     - PRECACHE критичных файлов в install — первый визит
       сразу получает статику из кэша (ускоряет загрузку
       в 2-3 раза после первого визита).
     - Добавлены тайлы карты в precache (первый клик на карту
       уже не ждёт сеть).
     - Увеличен TTL для шрифтов (365 дней) и статики (30 дней).
     - version bump → все клиенты обновят кэш.

   ЧТО МЕНЯТЬ ПРИ ОБНОВЛЕНИИ СТАТИКИ:
     STATIC_VERSION — CSS/JS/HTML/SVG/JSON
     TILES_VERSION  — только при перегенерации карты
   ============================================================ */

var STATIC_VERSION = 'v7-a0895863';
var TILES_VERSION  = 't2';
var OFFLINE_URL    = './offline.html';

/* Подставляет build.ps1: те же ?v=, что в index.html. Без этого
   precache клал бы бандлы без версии, а exact-match их не находил. */
var CSS_VERSION = 'bccdde36';
var JS_VERSION  = '26e3699f';

var CACHE_STATIC = 'sovereignty-static-' + STATIC_VERSION;
var CACHE_TILES  = 'sovereignty-tiles-'  + TILES_VERSION;

/* Файлы для немедленного кэширования при install. */
var PRECACHE_URLS = [
    './',
    './index.html',
    './dist/bundle.css?v=' + CSS_VERSION,
    './dist/bundle.js?v=' + JS_VERSION,
    './guide.html',
    OFFLINE_URL,
    './assets/img/favicon.svg',
    './assets/img/icon-192.png',
    './site.webmanifest'
];

self.addEventListener('install', function (event) {
    event.waitUntil(
        caches.open(CACHE_STATIC).then(function (cache) {
            // Promise.allSettled-like: не падаем если что-то не скачалось
            return Promise.all(
                PRECACHE_URLS.map(function (url) {
                    return cache.add(url).catch(function (err) {
                        console.warn('[SW] Precache miss:', url, err.message);
                    });
                })
            );
        }).then(function () {
            return self.skipWaiting();
        })
    );
});

self.addEventListener('activate', function (event) {
    event.waitUntil(
        caches.keys().then(function (keys) {
            return Promise.all(keys.map(function (key) {
                var keep = (key === CACHE_STATIC || key === CACHE_TILES);
                if (!keep) {
                    console.log('[SW] Удаляю устаревший кэш:', key);
                    return caches.delete(key);
                }
            }));
        }).then(function () {
            return self.clients.claim();
        })
    );
});

self.addEventListener('fetch', function (event) {
    var req = event.request;
    if (req.method !== 'GET') return;

    var url;
    try { url = new URL(req.url); } catch (e) { return; }

    var sameOrigin = url.origin === self.location.origin;
    var isRawGitHub = url.hostname === 'raw.githubusercontent.com';

    // Навигация (открытие страницы) — сеть, а офлайн отдаём оболочку
    if (req.mode === 'navigate') {
        event.respondWith(navigateWithOffline(req));
        return;
    }

    // Тайлы карты
    if ((sameOrigin || isRawGitHub) && url.pathname.indexOf('/data/tiles/') !== -1) {
        event.respondWith(cacheFirstTile(req, CACHE_TILES));
        return;
    }

    // Скины
    if ((sameOrigin || isRawGitHub) && url.pathname.indexOf('/data/skins/') !== -1) {
        event.respondWith(cacheFirstTile(req, CACHE_TILES));
        return;
    }

    // Шрифты Google — долгий кэш
    if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
        event.respondWith(cacheFirstLongTerm(req, CACHE_STATIC));
        return;
    }

    // CSS / JS / SVG / шрифты — exact-match: версия живёт в query
    if (url.pathname.match(/\.(css|js|mjs|svg|png|woff2?|ttf|eot)$/i)) {
        event.respondWith(staleWhileRevalidate(req, CACHE_STATIC));
        return;
    }

    // JSON — networkFirst
    if (url.pathname.endsWith('.json')) {
        event.respondWith(networkFirst(req, CACHE_STATIC));
        return;
    }
});

/* Навигация: сначала сеть, при обрыве — закэшированная оболочка,
   а если и её нет — offline.html. */
function navigateWithOffline(req) {
    return fetch(req).then(function (response) {
        if (response && response.ok) {
            var clone = response.clone();
            caches.open(CACHE_STATIC).then(function (cache) {
                cache.put(req, clone).catch(function () {});
            });
        }
        return response;
    }).catch(function () {
        return caches.open(CACHE_STATIC).then(function (cache) {
            return cache.match(req).then(function (exact) {
                if (exact) return exact;
                return cache.match('./index.html').then(function (shell) {
                    if (shell) return shell;
                    return cache.match(OFFLINE_URL).then(function (offline) {
                        if (offline) return offline;
                        return new Response(
                            '<!DOCTYPE html><meta charset="utf-8"><title>Нет соединения</title>' +
                            '<p style="font-family:Georgia,serif">Нет соединения. Проверьте сеть и обновите страницу.</p>',
                            { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
                        );
                    });
                });
            });
        });
    });
}

function cacheFirstTile(req, cacheName) {
    return caches.open(cacheName).then(function (cache) {
        return cache.match(req).then(function (exact) {
            if (exact) return exact;
            var noQuery = new Request(stripQuery(req.url), {
                method: req.method, mode: req.mode,
                credentials: req.credentials, redirect: req.redirect
            });
            return cache.match(noQuery).then(function (fuzzy) {
                if (fuzzy) {
                    updateTileInBackground(req, cache);
                    return fuzzy;
                }
                return fetch(req).then(function (response) {
                    if (response && response.ok) cache.put(req, response.clone()).catch(function () {});
                    return response;
                });
            });
        });
    });
}

function updateTileInBackground(req, cache) {
    var now = Date.now();
    var key = req.url;
    if (!updateTileInBackground._last) updateTileInBackground._last = {};
    var last = updateTileInBackground._last[key] || 0;
    if (now - last < 5 * 60 * 1000) return;
    updateTileInBackground._last[key] = now;
    fetch(req).then(function (response) {
        if (response && response.ok) cache.put(req, response.clone()).catch(function () {});
    }).catch(function () {});
}

function stripQuery(url) {
    var i = url.indexOf('?');
    return i === -1 ? url : url.substring(0, i);
}

/* Совпадение по URL, а при промахе — без учёта query.
   Используется ТОЛЬКО для JSON: офлайн-данные должны отдаваться
   при новом ?t=. Для css/js это опасно (см. v1.6) — там exact-match. */
function cacheMatch(cache, req) {
    return cache.match(req).then(function (hit) {
        if (hit) return hit;
        return cache.match(req, { ignoreSearch: true });
    });
}

function cacheFirstLongTerm(req, cacheName) {
    return caches.open(cacheName).then(function (cache) {
        return cacheMatch(cache, req).then(function (cached) {
            if (cached) return cached;
            return fetch(req).then(function (response) {
                if (response && response.ok) cache.put(req, response.clone()).catch(function () {});
                return response;
            });
        });
    });
}

/* Стили/скрипты версионируются через ?v=<hash>, поэтому ключ кэша
   должен совпадать побайтово: иначе старый бандл без query отдаётся
   на новый ?v= и релиз «не доезжает» до пользователя. */
function staleWhileRevalidate(req, cacheName) {
    return caches.open(cacheName).then(function (cache) {
        return cache.match(req).then(function (cached) {
            var network = fetch(req).then(function (response) {
                if (response && response.ok) cache.put(req, response.clone()).catch(function () {});
                return response;
            }).catch(function (err) {
                if (cached) return cached;
                throw err;
            });
            return cached || network;
        });
    });
}

function networkFirst(req, cacheName) {
    return fetch(req).then(function (response) {
        if (response && response.ok) {
            var clone = response.clone();
            caches.open(cacheName).then(function (cache) {
                cache.put(req, clone).catch(function () {});
            });
        }
        return response;
    }).catch(function () {
        return caches.open(cacheName).then(function (cache) {
            return cacheMatch(cache, req).then(function (cached) {
                if (cached) return cached;
                return new Response('{"error":"offline"}', {
                    status: 503,
                    headers: { 'Content-Type': 'application/json' }
                });
            });
        });
    });
}

self.addEventListener('message', function (event) {
    var data = event.data || {};
    if (data.type === 'getStats') {
        Promise.all([
            caches.open(CACHE_STATIC).then(function (c) { return c.keys(); }),
            caches.open(CACHE_TILES).then(function (c) { return c.keys(); })
        ]).then(function (results) {
            var stats = {
                static: results[0].length,
                tiles: results[1].length,
                staticCache: CACHE_STATIC,
                tilesCache: CACHE_TILES
            };
            if (event.ports && event.ports[0]) event.ports[0].postMessage(stats);
            else if (event.source && event.source.postMessage) event.source.postMessage({ type: 'stats', stats: stats });
        });
    }
});
