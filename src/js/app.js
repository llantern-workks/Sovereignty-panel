/* Sovereignty panel v6.2 — надёжная загрузка данных, карта не сбрасывается */
window.addEventListener('error', function (e) { console.error('[ERR] ' + e.message + ' @' + e.filename + ':' + e.lineno); });
var APP_VERSION = 'v6.2';

var GITHUB_OWNER = 'fjhjfvhfjhk';
var GITHUB_REPO  = 'Sovereignty-panel';
var GITHUB_BRANCH = 'main';
var DATA_RAW_URL = 'https://raw.githubusercontent.com/' + GITHUB_OWNER + '/' + GITHUB_REPO + '/' + GITHUB_BRANCH + '/data/server1.json';
var DATA_LOCAL_URL = 'data/server1.json';
var MAP_URL = 'data/map.png';
var TILES_PREFIX = 'data/tiles/';
var TILES_RAW_PREFIX = 'https://raw.githubusercontent.com/' + GITHUB_OWNER + '/' + GITHUB_REPO + '/' + GITHUB_BRANCH + '/data/tiles/';
var LOCAL_SKIN_DIR = 'data/skins/';
var GUIDE_URL = 'guide.html';

var SKIN_API = 'https://mc-heads.net', CRAFATAR = 'https://crafatar.com';
var STEVE_UUID = '8667ba71-b85a-4004-af54-457a9734eed7';
var REFRESH_INTERVAL_MS = 300000, LOCAL_SKIN_TIMEOUT_MS = 3000;
var FETCH_TIMEOUT_MS = 10000, DATA_RETRY_DELAYS = [2000, 5000];
var BLOCKS_PER_CHUNK = 16;
var DEFAULT_PIXELS_PER_BLOCK = 1;
var MARKER_BASE_PX = 32, MARKER_MIN_PX = 24, MARKER_MAX_PX = 48, MARKER_GROWTH_POWER = 0.5;
var PALETTE_FALLBACK = ['#6366f1','#ef4444','#10b981','#f59e0b','#8b5cf6','#06b6d4'];

var PVP_TTL_MS = 24 * 3600 * 1000;

/* v5.7: параметры маски видимости света (синхронизированы с TerrainRenderer). */
var LIGHT_RADIUS = 2;
var LIGHT_GRID = LIGHT_RADIUS * 2 + 1;
var LIGHT_GRID_CELLS = LIGHT_GRID * LIGHT_GRID;
var LIGHT_FULL_MASK = (1 << LIGHT_GRID_CELLS) - 1;

var LIGHT_ALPHA_TIER3 = 0.42;
var LIGHT_ALPHA_TIER2 = 0.32;
var LIGHT_ALPHA_TIER1 = 0.22;

var LIGHT_CELL_PX_TIER3 = 3;
var LIGHT_CELL_PX_TIER2 = 2;
var LIGHT_CELL_PX_TIER1 = 2;

var currentData = null, currentSort = 'claims';
var mapZoom = 1, mapOffsetX = 0, mapOffsetY = 0;
var isDragging = false, dragStartX = 0, dragStartY = 0, dragMoved = false;
var highlightedCountry = null, showPlayerMarkers = true, showBattleMarkers = true;
var mapImage = null, mapCanvas = null, mapCtx = null, mapReady = false;
var currentSkinViewer = null, rotatePaused = true;
var localSkinCache = new Map(), headCache = new Map(), localLoadedAttempted = new Set();

var tileCache = new Map();
var tileLoadInFlight = new Set();
var tilesMeta = null;
var useTiles = false;
var currentTilesVersion = 0;

var guideLoaded = false;
var guideLoadingPromise = null;

document.addEventListener('DOMContentLoaded', function () {
    console.log('[Sovereignty] ' + APP_VERSION + ' DOMContentLoaded');
    // initGuideNav НЕ в списке — он вызывается внутри loadGuide().
    ['initTabs','initSortTabs','initMapControls','initMapFullscreen','initCommandCopy',
     'initCommandSearch','initPlayerControls','initModalControls','initMapSymbolLegend'].forEach(function (fn) {
        try { window[fn](); } catch (e) { console.error(fn + ':', e); }
    });
    var rb = document.getElementById('refresh-btn');
    if (rb) rb.onclick = function () { loadData(); loadMap(); };
    var ar = document.getElementById('data-alert-retry');
    if (ar) ar.onclick = function () { loadData(); };
    loadData();
    setInterval(loadData, REFRESH_INTERVAL_MS);
    requestAnimationFrame(skinRotateLoop);
    window.addEventListener('resize', debounce(function () {
        if (currentData && currentData.online_history) drawSparkline(currentData.online_history);
        if (mapReady) applyMapTransform();
    }, 200));
    loadGuide();
});

function debounce(fn, ms) {
    var t = null;
    return function () {
        var args = arguments, ctx = this;
        if (t) clearTimeout(t);
        t = setTimeout(function () { fn.apply(ctx, args); }, ms);
    };
}

function skinRotateLoop() {
    if (currentSkinViewer && currentSkinViewer.autoRotate) {
        currentSkinViewer.rotation += 0.8;
        currentSkinViewer.apply();
    }
    requestAnimationFrame(skinRotateLoop);
}

/* ============ GUIDE LOADER (v5.9) ============ */

/**
 * Загружает guide.html в #guide-content и инициализирует навигацию.
 * v5.9: fallback на старую разметку, если #guide-content отсутствует.
 */
function loadGuide() {
    if (guideLoadingPromise) return guideLoadingPromise;

    var container = document.getElementById('guide-content');
    if (!container) {
        console.warn('[Guide] #guide-content не найден. Fallback на старую разметку #tab-guide.');
        try { initGuideNav(); } catch (e) { console.error('[Guide] initGuideNav (fallback):', e); }
        guideLoadingPromise = Promise.resolve();
        return guideLoadingPromise;
    }

    var url = GUIDE_URL + '?v=' + APP_VERSION;
    container.innerHTML = '<div class="empty-hint">⏳ Загрузка гайда...</div>';

    guideLoadingPromise = fetch(url, { cache: 'no-cache' })
        .then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.text();
        })
        .then(function (html) {
            container.innerHTML = html;
            guideLoaded = true;

            var count = container.querySelectorAll('.guide-section').length;
            console.log('[Guide] Загружено секций: ' + count);
            if (count === 0) {
                console.warn('[Guide] guide.html загружен, но .guide-section не найдены.');
            }

            try { initGuideNav(); }
            catch (e) { console.error('[Guide] initGuideNav:', e); }
        })
        .catch(function (err) {
            console.error('[Guide] Не удалось загрузить guide.html:', err);
            container.innerHTML =
                '<div class="empty-hint" style="color:#ef4444;">' +
                '❌ Не удалось загрузить гайд: ' + escapeHtml(err.message) + '<br>' +
                'Проверь, что файл <code>guide.html</code> лежит в корне репозитория.' +
                '</div>';
            guideLoadingPromise = null;
        });

    return guideLoadingPromise;
}

window.loadGuide = loadGuide;

/* ============ TABS ============ */
function initTabs() {
    document.querySelectorAll('.main-nav .nav-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
            var tab = btn.dataset.tab;
            document.querySelectorAll('.main-nav .nav-btn').forEach(function (b) { b.classList.remove('active'); });
            btn.classList.add('active');
            document.querySelectorAll('.tab-content').forEach(function (c) { c.classList.remove('active'); });
            var t = document.getElementById('tab-' + tab);
            if (t) t.classList.add('active');
            if (tab === 'map' && mapReady) setTimeout(resetMapView, 50);
            if (tab === 'overview' && currentData && currentData.online_history) setTimeout(function () { drawSparkline(currentData.online_history); }, 60);
        });
    });
}

function initSortTabs() {
    document.querySelectorAll('.tab[data-sort]').forEach(function (tab) {
        tab.addEventListener('click', function () {
            document.querySelectorAll('.tab[data-sort]').forEach(function (t) { t.classList.remove('active'); });
            tab.classList.add('active');
            currentSort = tab.dataset.sort;
            renderCountries();
        });
    });
}

/* ============ MODAL ============ */
function initModalControls() {
    document.querySelectorAll('[data-modal-close]').forEach(function (el) {
        el.addEventListener('click', function () { closePlayerModal(); });
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePlayerModal(); });
    var rotBtn = document.getElementById('skin-toggle-rotate');
    if (rotBtn) {
        updateRotateButton(rotBtn);
        rotBtn.onclick = function () {
            rotatePaused = !rotatePaused;
            if (currentSkinViewer) currentSkinViewer.autoRotate = !rotatePaused;
            updateRotateButton(rotBtn);
        };
    }
    var resetBtn = document.getElementById('skin-reset-view');
    if (resetBtn) resetBtn.onclick = function () {
        if (currentSkinViewer) { currentSkinViewer.rotation = 0; currentSkinViewer.rotationX = 0; currentSkinViewer.apply(); showToast('✓ Вид сброшен'); }
    };
    var nameBtn = document.getElementById('skin-toggle-name');
    if (nameBtn) nameBtn.onclick = function () {
        var tag = document.getElementById('skin-nametag');
        if (tag) tag.style.display = tag.style.display === 'none' ? 'block' : 'none';
    };
}

function updateRotateButton(btn) {
    if (!btn) return;
    var label = rotatePaused ? 'Вращение' : 'Пауза';
    var iconName = rotatePaused ? 'play' : 'pause';
    /* Пересобираем содержимое: textContent затёр бы SVG-иконку */
    btn.textContent = '';
    if (window.PanelIcons && typeof window.PanelIcons.element === 'function') {
        var svg = window.PanelIcons.element(iconName, 14);
        if (svg) btn.appendChild(svg);
    }
    btn.appendChild(document.createTextNode(label));
    if (rotatePaused) btn.classList.add('active');
    else btn.classList.remove('active');
}

function openPlayerModal() {
    var m = document.getElementById('player-modal');
    if (m) m.classList.add('show');
    document.body.style.overflow = 'hidden';
}
function closePlayerModal() {
    var m = document.getElementById('player-modal');
    if (m) m.classList.remove('show');
    document.body.style.overflow = '';
    if (currentSkinViewer) { try { currentSkinViewer.dispose(); } catch (e) {} currentSkinViewer = null; }
    rotatePaused = true;
    var btn = document.getElementById('skin-toggle-rotate');
    if (btn) updateRotateButton(btn);
}

/* ============ LOCAL SKINS ============ */
function preloadLocalSkins() {
    var players = currentData && currentData.players ? currentData.players : [];
    if (players.length === 0) return;
    var toLoad = players.filter(function (p) { return p.name && !localLoadedAttempted.has(p.name); });
    if (toLoad.length === 0) return;
    var done = 0, loaded = 0;
    toLoad.forEach(function (p) {
        localLoadedAttempted.add(p.name);
        loadLocalSkin(p.name).then(function () { loaded++; }).catch(function () {}).finally(function () {
            done++;
            if (done === toLoad.length) { console.log('[Skins] ' + loaded + '/' + toLoad.length); refreshHeadImages(); }
        });
    });
}
function loadLocalSkin(name) {
    if (localSkinCache.has(name)) return Promise.resolve(localSkinCache.get(name));
    var url = LOCAL_SKIN_DIR + encodeURIComponent(name) + '.png';
    return new Promise(function (resolve, reject) {
        var img = new Image(), fin = false;
        var timer = setTimeout(function () { if (fin) return; fin = true; img.src = ''; reject(new Error('timeout')); }, LOCAL_SKIN_TIMEOUT_MS);
        img.onload = function () {
            if (fin) return; fin = true; clearTimeout(timer);
            if (img.width < 64 || (img.height !== 32 && img.height !== 64)) { reject(new Error('bad')); return; }
            localSkinCache.set(name, img);
            try { headCache.set(name, headFromSkin(img)); } catch (e) {}
            resolve(img);
        };
        img.onerror = function () { if (fin) return; fin = true; clearTimeout(timer); reject(new Error('404')); };
        img.src = url;
    });
}
function headFromSkin(skinImg) {
    var c = document.createElement('canvas');
    c.width = 8; c.height = 8;
    var ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(skinImg, 8, 8, 8, 8, 0, 0, 8, 8);
    if (skinImg.width >= 64 && skinImg.height >= 64) ctx.drawImage(skinImg, 40, 8, 8, 8, 0, 0, 8, 8);
    return c.toDataURL('image/png');
}
function getHeadUrl(name, size) {
    if (headCache.has(name)) return headCache.get(name);
    return SKIN_API + '/avatar/' + encodeURIComponent(name) + '?size=' + (size || 64);
}
function refreshHeadImages() {
    document.querySelectorAll('img[data-pname]').forEach(function (img) {
        var n = img.getAttribute('data-pname');
        if (headCache.has(n)) img.src = headCache.get(n);
    });
}

/* ============ DATA ============ */
var dataLoading = false;

function loadData() {
    if (dataLoading) return;
    dataLoading = true;
    console.log('[Sovereignty] loadData');
    var tbody = document.getElementById('countries-body');
    /* Ошибка прошлой загрузки не должна затирать уже показанные данные */
    if (!currentData && tbody && tbody.children.length <= 1) {
        tbody.innerHTML = '<tr><td colspan="8" class="loading">⏳ Загрузка...</td></tr>';
    }
    attemptDataLoad(0);
}

function attemptDataLoad(attempt) {
    var bust = '?t=' + Date.now() + '&v=' + APP_VERSION;
    fetchWithFallback(DATA_RAW_URL + bust, DATA_LOCAL_URL + bust)
        .then(function (text) {
            if (!text || !text.trim()) throw new Error('Пустой файл');
            currentData = JSON.parse(text);
            dataLoading = false;
            hideDataAlert();
            console.log('[Sovereignty] ok, players: ' + ((currentData.players || []).length) +
                ', lights: ' + ((currentData.lights || []).length) +
                ', pvp: ' + ((currentData.pvp_events || []).length));
            safeRender();
            loadMap();
            setTimeout(preloadLocalSkins, 0);
        })
        .catch(function (err) {
            if (attempt < DATA_RETRY_DELAYS.length) {
                var delay = DATA_RETRY_DELAYS[attempt];
                console.warn('[Sovereignty] data load failed (' + (attempt + 1) + '/' + (DATA_RETRY_DELAYS.length + 1) +
                    '): ' + err.message + ' — retry in ' + delay + 'ms');
                setTimeout(function () { attemptDataLoad(attempt + 1); }, delay);
                return;
            }
            dataLoading = false;
            console.error('[Sovereignty] data load failed:', err);
            handleDataError(err);
        });
}

function handleDataError(err) {
    var msg = (err && err.message) ? err.message : 'неизвестная ошибка';
    if (currentData) {
        var ago = currentData.updated_at ? timeAgo(currentData.updated_at) : '';
        showDataAlert('Не удалось обновить данные (' + msg + '). Показаны последние загруженные' +
            (ago ? ', обновлены ' + ago : '') + '.');
        return;
    }
    var sn = document.getElementById('server-name'); if (sn) sn.textContent = '⚠ Ошибка';
    var tbody = document.getElementById('countries-body');
    if (tbody) tbody.innerHTML = '<tr><td colspan="8" class="loading" style="color:#ef4444;">❌ ' + escapeHtml(msg) + '</td></tr>';
    showDataAlert('Не удалось загрузить данные (' + msg + ').');
}

function showDataAlert(text) {
    var box = document.getElementById('data-alert');
    var label = document.getElementById('data-alert-text');
    if (label) label.textContent = text;
    if (box) box.hidden = false;
}

function hideDataAlert() {
    var box = document.getElementById('data-alert');
    if (box) box.hidden = true;
}

function fetchWithTimeout(url, ms) {
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, ms);
    var opts = { cache: 'no-store' };
    if (ctrl) opts.signal = ctrl.signal;
    function done() { clearTimeout(timer); }
    return fetch(url, opts).then(function (r) {
        done();
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.text();
    }, function (err) {
        done();
        if (err && err.name === 'AbortError') throw new Error('таймаут ' + Math.round(ms / 1000) + ' с');
        throw err;
    });
}

function fetchWithFallback(primaryUrl, fallbackUrl) {
    return fetchWithTimeout(primaryUrl, FETCH_TIMEOUT_MS)
        .catch(function (primaryErr) {
            console.warn('[Sovereignty] primary failed (' + primaryErr.message + '), fallback');
            return fetchWithTimeout(fallbackUrl, FETCH_TIMEOUT_MS)
                .catch(function (fallbackErr) {
                    throw new Error('Оба источника упали: ' + primaryErr.message + ' | ' + fallbackErr.message);
                });
        });
}

function safeRender() {
    var steps = [
        ['renderMeta',          renderMeta],
        ['renderCountries',     renderCountries],
        ['renderLegend',        renderLegend],
        ['renderPlayers',       renderPlayers],
        ['renderBonus',         renderBonus],
        ['renderEventLog',      renderEventLog],
        ['renderPlayerMarkers', renderPlayerMarkers],
        ['renderBattleMarkers', renderBattleMarkers],
        ['renderNightLights',   renderNightLights],
        ['drawSparkline',       function () { drawSparkline(currentData.online_history || []); }]
    ];
    for (var i = 0; i < steps.length; i++) {
        try { steps[i][1](); }
        catch (e) { console.error('[Sovereignty] ' + steps[i][0] + ' failed:', e); }
    }
}

function setBadgeText(el, text) {
    if (!el) return;
    var label = el.querySelector('.badge-text');
    if (label) label.textContent = text;
    else el.textContent = text;
}

function renderMeta() {
    var sn = document.getElementById('server-name'); if (sn) sn.textContent = currentData.server_name || 'Сервер';
    var ob = document.getElementById('online-badge');
    var onlineNow = currentData.online_players || 0, maxNow = currentData.max_players || 0;
    if (ob) setBadgeText(ob, 'Онлайн: ' + onlineNow + ' / ' + maxNow);
    /* Онлайн в заголовке вкладки — видно, даже когда панель свернута */
    document.title = 'Sovereignty · ' + onlineNow + '/' + maxNow + ' онлайн';
    var upd = currentData.updated_at;
    if (upd) {
        var m = Math.floor((Date.now() - upd) / 60000);
        var ago = m < 1 ? 'только что' : m < 60 ? m + ' мин назад' : Math.floor(m / 60) + ' ч назад';
        var ub = document.getElementById('updated-badge'); setBadgeText(ub, 'Обновлено: ' + ago);
    }
    var countries = getRankedCountries(), players = currentData.players || [];
    setText('countries-count', countries.length);
    setText('total-claims', countries.reduce(function (s, c) { return s + (c.claims || 0); }, 0).toLocaleString('ru-RU'));
    setText('total-bank', formatMoney(countries.reduce(function (s, c) { return s + (c.bank || 0); }, 0)));
    setText('total-energy', countries.reduce(function (s, c) { return s + (c.energy || 0); }, 0).toFixed(1));
    var tp = document.getElementById('total-players');
    if (tp) {
        if (players.length > 0) {
            var online = players.filter(function (p) { return p.online; }).length;
            tp.textContent = online > 0 ? online + ' / ' + players.length : String(players.length);
        } else tp.textContent = String(currentData.online_players || 0);
    }
}

function getCountryColor(country) {
    if (!country) return '#6366f1';
    if (country.color) return country.color;
    var h = 0;
    var name = country.name || '';
    for (var i = 0; i < name.length; i++) { h = ((h << 5) - h) + name.charCodeAt(i); h |= 0; }
    return PALETTE_FALLBACK[Math.abs(h) % PALETTE_FALLBACK.length];
}

function setText(id, v) { var el = document.getElementById(id); if (el) el.textContent = v; }

/* ============ СПАВН-СТРАНА ============
   Сервер отдаёт тип страны (country_type=spawn). Карте она нужна —
   по ней рисуются границы и легенда; в топы и счётчики не попадает. */
function isSpawnCountry(c) {
    return !!c && String(c.type || '').toLowerCase() === 'spawn';
}

function getRankedCountries() {
    var list = (currentData && currentData.countries) || [];
    return list.filter(function (c) { return !isSpawnCountry(c); });
}

/* ============ COUNTRIES ============ */
function renderCountries() {
    if (!currentData) return;
    var countries = getRankedCountries().slice();
    countries.sort(function (a, b) {
        if (currentSort === 'bank') return (b.bank || 0) - (a.bank || 0);
        if (currentSort === 'energy') return (b.energy || 0) - (a.energy || 0);
        if (currentSort === 'allies') return (b.allies || 0) - (a.allies || 0);
        if (currentSort === 'activity') return (b.activity || 0) - (a.activity || 0);
        return (b.claims || 0) - (a.claims || 0);
    });
    var tbody = document.getElementById('countries-body');
    if (!tbody) return;
    if (countries.length === 0) { tbody.innerHTML = '<tr><td colspan="8" class="loading">Пока нет стран.</td></tr>'; return; }
    tbody.innerHTML = countries.map(function (c, i) {
        var rc = i === 0 ? 'top-1' : i === 1 ? 'top-2' : i === 2 ? 'top-3' : '';
        var color = getCountryColor(c);
        var activity = c.activity || 0;
        var delta = c.claims_delta_7d || 0;
        var deltaHtml = delta > 0 ? '<span style="color:#10b981;">+' + delta + '</span>' :
                        delta < 0 ? '<span style="color:#ef4444;">' + delta + '</span>' :
                        '<span style="color:#8b91a6;">0</span>';
        var capIcon = c.capital ? ' 🏛️' : '';
        return '<tr class="' + rc + '" onclick="showDetails(\'' + escapeAttr(c.name) + '\')">' +
            '<td class="rank">#' + (i + 1) + '</td>' +
            '<td class="name"><span class="country-dot" style="background:' + color + ';"></span> ' + escapeHtml(c.name || '?') + capIcon + '</td>' +
            '<td>' + escapeHtml(c.owner || '?') + '</td>' +
            '<td>' + (c.claims || 0) + ' / ' + (c.max_claims || '?') + ' <span class="delta">(' + deltaHtml + ')</span></td>' +
            '<td class="money">' + formatMoney(c.bank || 0) + '</td>' +
            '<td class="energy">' + (c.energy || 0).toFixed(1) + '</td>' +
            '<td>' + activity + '</td>' +
            '<td>' + (c.pacts || 0) + '</td></tr>';
    }).join('');
}

/* ============ EVENT LOG ============ */
function renderEventLog() {
    var list = document.getElementById('event-log-list');
    if (!list) return;
    var events = currentData.event_log || [];
    if (events.length === 0) {
        list.innerHTML = '<div class="event-log-empty">Пока тихо. События появятся здесь.</div>';
        return;
    }
    list.innerHTML = events.slice(0, 20).map(function (e) {
        var typeClass = 'event-type-' + (e.type || 'info');
        return '<div class="event-log-item ' + typeClass + '">' +
            '<div class="event-log-icon">' + escapeHtml(e.icon || '•') + '</div>' +
            '<div class="event-log-body">' +
            '<div class="event-log-msg">' + escapeHtml(e.message || '') + '</div>' +
            '<div class="event-log-time">' + timeAgo(e.ts) + '</div>' +
            '</div></div>';
    }).join('');
}

/* ============ SPARKLINE ============ */
function drawSparkline(history) {
    var canvas = document.getElementById('sparkline-canvas');
    if (!canvas) return;
    var wrap = canvas.parentElement;
    if (!wrap) return;
    var dpr = window.devicePixelRatio || 1;
    var w = wrap.clientWidth || 800;
    var h = 160;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    var ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    ctx.fillStyle = '#0f1117';
    ctx.fillRect(0, 0, w, h);

    if (!history || history.length < 2) {
        ctx.fillStyle = '#8b91a6';
        ctx.font = '14px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Нет данных за 24 часа', w / 2, h / 2);
        setText('online-now', '0'); setText('online-avg', '0'); setText('online-peak', '0');
        return;
    }

    var maxCount = 1, sum = 0;
    history.forEach(function (h) { if (h.count > maxCount) maxCount = h.count; sum += h.count; });
    var avg = Math.round(sum / history.length);
    var now = history[history.length - 1].count;
    setText('online-now', String(now));
    setText('online-avg', String(avg));
    setText('online-peak', String(maxCount));

    ctx.strokeStyle = '#2a2f3e';
    ctx.lineWidth = 1;
    for (var i = 1; i <= 3; i++) {
        var y = h - (h / 4) * i;
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }

    var grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(99,102,241,0.55)');
    grad.addColorStop(1, 'rgba(99,102,241,0.02)');

    var pts = [];
    var n = history.length;
    var stepX = w / Math.max(1, n - 1);
    history.forEach(function (h, idx) {
        var x = idx * stepX;
        var y = h - (h.count / maxCount) * (h - 20) - 10;
        pts.push({ x: x, y: y });
    });

    ctx.beginPath();
    ctx.moveTo(pts[0].x, h);
    pts.forEach(function (p) { ctx.lineTo(p.x, p.y); });
    ctx.lineTo(pts[pts.length - 1].x, h);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    pts.forEach(function (p, i) { if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
    ctx.strokeStyle = '#818cf8';
    ctx.lineWidth = 2;
    ctx.stroke();

    var peakIdx = history.reduce(function (best, h, i, arr) { return h.count > arr[best].count ? i : best; }, 0);
    var peakPt = pts[peakIdx];
    ctx.beginPath();
    ctx.arc(peakPt.x, peakPt.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#fbbf24';
    ctx.fill();

    ctx.fillStyle = '#8b91a6';
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('Пик ' + maxCount, w - 8, 18);
    ctx.textAlign = 'left';
    ctx.fillText('24ч назад', 8, h - 6);
    ctx.textAlign = 'right';
    ctx.fillText('сейчас', w - 8, h - 6);
}

/* ============ MAP ============ */
function loadMap() {
    var ph = document.getElementById('map-placeholder');
    var canvas = document.getElementById('map-canvas'); if (!canvas) return;

    var meta = currentData && currentData.map_meta;
    if (meta && meta.tiles_grid && meta.tiles_grid.enabled) {
        var wasReady = mapReady;
        var newVersion = meta.tiles_version || 0;
        var versionChanged = (newVersion !== currentTilesVersion);
        if (versionChanged) {
            console.log('[Tiles] tiles_version changed: ' + currentTilesVersion + ' → ' + newVersion);
            tileCache.clear();
            tileLoadInFlight.clear();
            currentTilesVersion = newVersion;
        }

        useTiles = true;
        tilesMeta = {
            cols: meta.tiles_grid.cols,
            rows: meta.tiles_grid.rows,
            tile_size: meta.tiles_grid.tile_size,
            img_width: meta.img_width,
            img_height: meta.img_height,
            path_prefix: meta.tiles_grid.path_prefix || TILES_PREFIX,
            version: newVersion
        };
        setupCanvasForTiles(tilesMeta.img_width, tilesMeta.img_height);
        mapReady = true;
        if (ph) ph.style.display = 'none';
        canvas.style.display = 'block';
        if (window.MapLayers) window.MapLayers.onMapReady(tilesMeta.img_width, tilesMeta.img_height, meta);
        /* v6.2: не сбрасываем зум/пан при плановом обновлении данных */
        if (!wasReady || versionChanged) setTimeout(resetMapView, 50);
        renderPlayerMarkers();
        renderBattleMarkers();
        renderNightLights();
        return;
    }

    useTiles = false;
    var img = new Image(); img.crossOrigin = 'anonymous';
    img.onload = function () {
        var first = !mapReady;
        mapImage = img;
        setupCanvas(img.naturalWidth, img.naturalHeight);
        mapReady = true;
        if (ph) ph.style.display = 'none';
        canvas.style.display = 'block';
        if (window.MapLayers && meta) window.MapLayers.onMapReady(img.naturalWidth, img.naturalHeight, meta);
        if (first) setTimeout(resetMapView, 50); else applyMapTransform();
        renderPlayerMarkers();
        renderBattleMarkers();
        renderNightLights();
    };
    img.onerror = function () {
        mapReady = false; canvas.style.display = 'none';
        if (ph) { ph.style.display = 'block'; ph.innerHTML = '<div class="map-placeholder-icon">🗺️</div><p>Карта не сгенерирована.</p>'; }
    };
    img.src = MAP_URL + '?t=' + Date.now() + '&v=' + APP_VERSION;
}

function setupCanvasForTiles(w, h) {
    var canvas = document.getElementById('map-canvas');
    canvas.width = w; canvas.height = h;
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    mapCanvas = canvas;
    mapCtx = canvas.getContext('2d', { willReadFrequently: true });
    mapCtx.fillStyle = '#0f1117';
    mapCtx.fillRect(0, 0, w, h);
    loadAllTiles();
}

function loadAllTiles() {
    if (!tilesMeta) return;
    var total = tilesMeta.cols * tilesMeta.rows;
    console.log('[Tiles] Loading ' + total + ' tiles (' + tilesMeta.cols + '×' + tilesMeta.rows +
                ') v=' + tilesMeta.version);
    var loaded = 0;
    for (var ty = 0; ty < tilesMeta.rows; ty++) {
        for (var tx = 0; tx < tilesMeta.cols; tx++) {
            loadTile(tx, ty, function () {
                loaded++;
                if (loaded === total) console.log('[Tiles] All ' + total + ' loaded');
            });
        }
    }
}

function loadTile(tx, ty, onLoaded) {
    var key = tx + '_' + ty;
    if (tileCache.has(key)) {
        drawTileOnCanvas(tx, ty, tileCache.get(key));
        if (onLoaded) onLoaded();
        return;
    }
    if (tileLoadInFlight.has(key)) {
        if (onLoaded) onLoaded();
        return;
    }
    tileLoadInFlight.add(key);

    var v = tilesMeta.version || APP_VERSION;
    var urlLocal = TILES_PREFIX + tx + '_' + ty + '.png?v=' + v;
    var urlRaw = TILES_RAW_PREFIX + tx + '_' + ty + '.png?v=' + v;

    var img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = function () {
        tileCache.set(key, img);
        tileLoadInFlight.delete(key);
        drawTileOnCanvas(tx, ty, img);
        if (onLoaded) onLoaded();
    };
    img.onerror = function () {
        img.onerror = function () {
            tileLoadInFlight.delete(key);
            console.warn('[Tiles] Failed to load ' + tx + '_' + ty);
        };
        img.src = urlRaw;
    };
    img.src = urlLocal;
}

function drawTileOnCanvas(tx, ty, img) {
    if (!mapCtx || !tilesMeta) return;
    var x = tx * tilesMeta.tile_size;
    var y = ty * tilesMeta.tile_size;
    mapCtx.drawImage(img, x, y);
}

function setupCanvas(w, h) {
    var canvas = document.getElementById('map-canvas');
    canvas.width = w; canvas.height = h;
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    mapCanvas = canvas;
    mapCtx = canvas.getContext('2d', { willReadFrequently: true });
    if (mapImage) mapCtx.drawImage(mapImage, 0, 0);
}

function initMapControls() {
    var vp = document.getElementById('map-viewport'); if (!vp) return;
    vp.addEventListener('mousedown', function (e) {
        if (!mapReady || e.target.closest('.map-marker') || e.target.closest('.battle-marker') || e.target.closest('.map-layers-panel') || e.target.closest('.map-layers-restore')) return;
        isDragging = true; dragMoved = false;
        dragStartX = e.clientX - mapOffsetX; dragStartY = e.clientY - mapOffsetY;
    });
    window.addEventListener('mousemove', function (e) {
        if (!isDragging) return;
        var nx = e.clientX - dragStartX, ny = e.clientY - dragStartY;
        if (Math.abs(nx - mapOffsetX) > 3 || Math.abs(ny - mapOffsetY) > 3) dragMoved = true;
        mapOffsetX = nx; mapOffsetY = ny;
        applyMapTransform();
    });
    window.addEventListener('mouseup', function () { isDragging = false; });
    vp.addEventListener('click', function (e) {
        if (!mapReady || dragMoved || e.target.closest('.map-marker') || e.target.closest('.battle-marker') || e.target.closest('.map-layers-panel') || e.target.closest('.map-layers-restore')) return;
        handleMapClick(e);
    });
    vp.addEventListener('wheel', function (e) {
        if (!mapReady) return;
        if (e.target.closest('.map-layers-panel')) return;
        e.preventDefault();
        var rect = vp.getBoundingClientRect();
        var cx = e.clientX - rect.left, cy = e.clientY - rect.top;
        var ix = (cx - mapOffsetX) / mapZoom, iy = (cy - mapOffsetY) / mapZoom;
        mapZoom = Math.max(0.1, Math.min(12, mapZoom * (e.deltaY > 0 ? 0.9 : 1.1)));
        mapOffsetX = cx - ix * mapZoom; mapOffsetY = cy - iy * mapZoom;
        applyMapTransform();
    }, { passive: false });
    var rb = document.getElementById('map-reset'); if (rb) rb.addEventListener('click', resetMapView);
    var cb = document.getElementById('map-clear-highlight');
    if (cb) cb.addEventListener('click', function () {
        highlightedCountry = null;
        document.querySelectorAll('.legend-item').forEach(function (el) { el.classList.remove('highlight'); });
        var cd = document.getElementById('country-details'); if (cd) cd.style.display = 'none';
    });
    var sp = document.getElementById('map-show-players');
    if (sp) sp.addEventListener('change', function () {
        showPlayerMarkers = sp.checked;
        if (window.MapLayers) window.MapLayers.getState().players = showPlayerMarkers;
        renderPlayerMarkers();
    });
}

function initMapFullscreen() {
    var btn = document.getElementById('map-fullscreen');
    if (!btn) return;
    btn.addEventListener('click', function () {
        var vp = document.getElementById('map-viewport');
        if (!vp) return;
        if (!document.fullscreenElement && !document.webkitFullscreenElement) {
            var req = vp.requestFullscreen || vp.webkitRequestFullscreen || vp.mozRequestFullScreen;
            if (!req) { showToast('Fullscreen не поддерживается'); return; }
            var promise = req.call(vp);
            if (promise && promise.catch) promise.catch(function (err) { showToast('Fullscreen: ' + err.message); });
        } else {
            var exit = document.exitFullscreen || document.webkitExitFullscreen;
            if (exit) exit.call(document);
        }
    });
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);
}

function onFullscreenChange() {
    var btn = document.getElementById('map-fullscreen');
    var hint = document.getElementById('map-fullscreen-hint');
    var isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
    if (btn) btn.textContent = isFs ? '⛶ Выйти (Esc)' : '⛶ Полный экран';
    if (hint) hint.style.display = isFs ? 'block' : 'none';
    document.body.classList.toggle('map-fullscreen-active', isFs);
    setTimeout(function () {
        if (mapReady) resetMapView();
        if (currentData && currentData.online_history) drawSparkline(currentData.online_history);
        var panel = document.getElementById('map-layers-panel');
        if (panel && window.MapLayers) {
            var visible = window.MapLayers.getState().panelVisible !== false;
            panel.style.display = visible ? '' : 'none';
        }
    }, 120);
}

function handleMapClick(e) {
    var vp = document.getElementById('map-viewport');
    var rect = vp.getBoundingClientRect();
    var cx = e.clientX - rect.left, cy = e.clientY - rect.top;
    var ix = Math.round((cx - mapOffsetX) / mapZoom), iy = Math.round((cy - mapOffsetY) / mapZoom);
    if (ix < 0 || iy < 0 || ix >= mapCanvas.width || iy >= mapCanvas.height) return;
    var px; try { px = mapCtx.getImageData(ix, iy, 1, 1).data; } catch (err) { return; }
    if (px[3] < 10) return;
    var countries = currentData && currentData.countries ? currentData.countries : [];
    var bestIdx = -1, bestDist = 120;
    countries.forEach(function (c, i) {
        var hex = getCountryColor(c).replace('#', '');
        var rgb = [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
        var d = Math.sqrt(Math.pow(px[0] - rgb[0], 2) + Math.pow(px[1] - rgb[1], 2) + Math.pow(px[2] - rgb[2], 2));
        if (d < bestDist) { bestDist = d; bestIdx = i; }
    });
    if (bestIdx === -1) return;
    var country = countries[bestIdx];
    highlightCountry(country.name);
    document.querySelectorAll('.main-nav .nav-btn').forEach(function (b) { b.classList.remove('active'); });
    var ov = document.querySelector('.main-nav .nav-btn[data-tab="overview"]'); if (ov) ov.classList.add('active');
    document.querySelectorAll('.tab-content').forEach(function (c) { c.classList.remove('active'); });
    var ovTab = document.getElementById('tab-overview'); if (ovTab) ovTab.classList.add('active');
    showDetails(country.name);
}

function applyMapTransform() {
    var canvas = document.getElementById('map-canvas'),
        overlay = document.getElementById('map-overlay'),
        battleLayer = document.getElementById('map-battle-layer'),
        nightLayer = document.getElementById('map-night-layer');
    if (!canvas) return;
    var t = 'translate(' + mapOffsetX + 'px,' + mapOffsetY + 'px) scale(' + mapZoom + ')';
    canvas.style.transform = t;
    if (overlay) { overlay.style.transform = t; updateMarkerScale(); }
    if (battleLayer) { battleLayer.style.transform = t; }
    if (nightLayer) { nightLayer.style.transform = t; }
    if (window.MapLayers) window.MapLayers.applyTransform(t);
    var dn = document.getElementById('map-daynight');
    if (dn) dn.style.transform = t;
}

function updateMarkerScale() {
    var overlay = document.getElementById('map-overlay'); if (!overlay) return;
    var z = Math.max(0.05, mapZoom);
    var desired = MARKER_BASE_PX * Math.pow(z, MARKER_GROWTH_POWER);
    var clamped = Math.max(MARKER_MIN_PX, Math.min(MARKER_MAX_PX, desired));
    overlay.style.setProperty('--marker-counter', (clamped / (MARKER_BASE_PX * z)).toFixed(4));
}

function resetMapView() {
    var canvas = document.getElementById('map-canvas'), vp = document.getElementById('map-viewport');
    if (!canvas || !vp || !mapReady) return;
    var vw = vp.clientWidth, vh = vp.clientHeight, iw = mapCanvas.width, ih = mapCanvas.height;
    var scale = Math.min(vw / iw, vh / ih) * 0.98;
    mapZoom = scale;
    mapOffsetX = (vw - iw * scale) / 2; mapOffsetY = (vh - ih * scale) / 2;
    applyMapTransform();
}

function worldToImagePx(x, z, meta) {
    var ppb = (meta && typeof meta.pixels_per_block === 'number' && meta.pixels_per_block > 0)
        ? meta.pixels_per_block
        : DEFAULT_PIXELS_PER_BLOCK;
    return {
        px: (x - meta.min_chunk_x * BLOCKS_PER_CHUNK) * ppb,
        pz: (z - meta.min_chunk_z * BLOCKS_PER_CHUNK) * ppb
    };
}

/* ============ ЦВЕТА МАРКЕРОВ ============ */
/* country_color приходит с сервера «в чистом виде»; на пергаментной карте
   кислотные цвета выбиваются, поэтому ободок осветляем, подложку затемняем. */
function clampByte(v) { return Math.max(0, Math.min(255, Math.round(v))); }
function hexToRgb(hex) {
    var h = String(hex || '').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (!/^[0-9a-f]{6}$/i.test(h)) return null;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
function rgbToHex(rgb) {
    return '#' + rgb.map(function (v) {
        var s = clampByte(v).toString(16);
        return s.length === 1 ? '0' + s : s;
    }).join('');
}
function mixColor(a, b, t) {
    var A = hexToRgb(a), B = hexToRgb(b);
    if (!A || !B) return a;
    var k = Math.max(0, Math.min(1, t));
    return rgbToHex([A[0] + (B[0] - A[0]) * k, A[1] + (B[1] - A[1]) * k, A[2] + (B[2] - A[2]) * k]);
}
function markerColor(hex, t, to) {
    return mixColor(hexToRgb(hex) ? hex : '#A88A48', to, t);
}

function renderPlayerMarkers() {
    var overlay = document.getElementById('map-overlay'); if (!overlay) return;
    if (!showPlayerMarkers || !mapReady || !currentData) { overlay.innerHTML = ''; return; }
    var meta = currentData.map_meta, players = currentData.players || [];
    if (!meta || players.length === 0) { overlay.innerHTML = ''; return; }
    var markers = [];
    players.forEach(function (p) {
        var pos = p.position;
        if (!pos || pos.x == null || pos.z == null) return;
        if (pos.world && meta.world && pos.world !== meta.world) return;
        var pt = worldToImagePx(pos.x, pos.z, meta);
        if (pt.px < 0 || pt.pz < 0 || pt.px > mapCanvas.width || pt.pz > mapCanvas.height) return;
        var name = p.name || '?';
        var headUrl = getHeadUrl(name, 32);
        var fallback = SKIN_API + '/avatar/Steve?size=32';
        var cc = p.country_color || '#A88A48';
        var borderColor = markerColor(cc, 0.55, '#F4EBD3');
        var coatColor = markerColor(cc, 0.68, '#241708');
        var staleClass = pos.stale ? ' stale' : '';
        markers.push('<div class="map-marker ' + (p.online ? 'online' : '') + staleClass + '"' +
            ' style="left:' + pt.px + 'px;top:' + pt.pz + 'px;--marker-color:' + borderColor + ';--marker-coat:' + coatColor + ';"' +
            ' data-name="' + escapeAttr(name) + '"' +
            ' role="button" tabindex="0" aria-label="' + escapeAttr(name) + '"' +
            ' onclick="openPlayer(\'' + escapeAttr(name) + '\');event.stopPropagation();"' +
            ' onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();openPlayer(\'' + escapeAttr(name) + '\');}"' +
            ' title="' + escapeAttr(name) + (pos.stale ? ' (последняя позиция)' : '') + '">' +
            '<div class="map-marker-content">' +
            '<span class="map-marker-ring" aria-hidden="true"></span>' +
            '<img class="map-marker-head" src="' + headUrl + '" data-pname="' + escapeAttr(name) + '" alt=""' +
            ' onerror="this.onerror=null;this.src=\'' + fallback + '\'">' +
            '<span class="map-marker-label">' + escapeHtml(name) + '</span>' +
            '</div></div>');
    });
    overlay.innerHTML = markers.join('');
    updateMarkerScale();
}

/* ============ BATTLE MARKERS ============ */
function renderBattleMarkers() {
    var layer = document.getElementById('map-battle-layer');
    if (!layer) return;
    if (!showBattleMarkers || !mapReady || !currentData) { layer.innerHTML = ''; return; }
    var meta = currentData.map_meta;
    var events = currentData.pvp_events || [];
    if (!meta || events.length === 0) { layer.innerHTML = ''; return; }

    var now = Date.now();
    var markers = [];
    events.forEach(function (e) {
        if (!e.w || meta.world !== e.w) return;
        if (e.x == null || e.z == null) return;
        var pt = worldToImagePx(e.x, e.z, meta);
        if (pt.px < 0 || pt.pz < 0 || pt.px > mapCanvas.width || pt.pz > mapCanvas.height) return;

        var age = Math.max(0, Math.min(1, (now - e.ts) / PVP_TTL_MS));
        var freshness = 1 - age;
        var size = 14 + freshness * 18;
        var opacity = 0.35 + freshness * 0.55;

        var title = (e.k || '?') + ' ⚔ ' + (e.v || '?') + ' (' + timeAgo(e.ts) + ')';
        markers.push('<div class="battle-marker" style="left:' + pt.px + 'px;top:' + pt.pz + 'px;' +
            'width:' + size + 'px;height:' + size + 'px;' +
            '--pulse-opacity:' + opacity.toFixed(2) + ';' +
            '--pulse-dur:' + (1.4 + freshness * 0.8).toFixed(2) + 's;' +
            '" title="' + escapeAttr(title) + '"></div>');
    });
    layer.innerHTML = markers.join('');
}

/* ============ NIGHT LIGHTS (v5.7: canvas + mask) ============ */

function nightIntensity(worldTime) {
    if (worldTime == null || worldTime < 0) return 0.25;
    if (worldTime < 1000) {
        var t = worldTime / 1000.0;
        return 1.0 - t * 0.75;
    }
    if (worldTime < 11000) return 0.25;
    if (worldTime < 13000) {
        var t2 = (worldTime - 11000) / 2000.0;
        return 0.25 + t2 * 0.75;
    }
    if (worldTime < 22000) return 1.0;
    var t3 = (worldTime - 22000) / 2000.0;
    return 1.0 - t3 * 0.75;
}

function ensureNightCanvas() {
    var el = document.getElementById('map-night-layer');
    if (!el) return null;
    if (el.tagName === 'CANVAS') return el;

    var c = el.querySelector('canvas');
    if (!c) {
        c = document.createElement('canvas');
        c.style.position = 'absolute';
        c.style.left = '0';
        c.style.top = '0';
        c.style.imageRendering = 'pixelated';
        c.style.pointerEvents = 'none';
        el.appendChild(c);
    }
    return c;
}

function renderNightLights() {
    var canvas = ensureNightCanvas();
    if (!canvas || !canvas.getContext) return;
    if (!mapReady || !currentData) {
        var g0 = canvas.getContext('2d');
        if (g0) g0.clearRect(0, 0, canvas.width, canvas.height);
        return;
    }

    var meta = currentData.map_meta;
    var lights = currentData.lights || [];

    var W = mapCanvas.width;
    var H = mapCanvas.height;
    if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
        canvas.style.width = W + 'px';
        canvas.style.height = H + 'px';
    }

    var ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, W, H);

    if (!meta || lights.length === 0) return;

    var intensity = nightIntensity(meta.world_time);
    if (intensity < 0.02) return;

    var ppb = (typeof meta.pixels_per_block === 'number' && meta.pixels_per_block > 0)
        ? meta.pixels_per_block : 1;

    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = false;

    for (var i = 0; i < lights.length; i++) {
        var l = lights[i];
        if (l.w && meta.world && l.w !== meta.world) continue;
        if (l.x == null || l.z == null) continue;

        var pt = worldToImagePx(l.x, l.z, meta);
        var cx = pt.px;
        var cz = pt.pz;
        if (cx < -64 || cz < -64 || cx > W + 64 || cz > H + 64) continue;

        var tier = l.t || 1;
        var cellPx, baseAlpha;
        switch (tier) {
            case 3: cellPx = LIGHT_CELL_PX_TIER3; baseAlpha = LIGHT_ALPHA_TIER3; break;
            case 2: cellPx = LIGHT_CELL_PX_TIER2; baseAlpha = LIGHT_ALPHA_TIER2; break;
            default: cellPx = LIGHT_CELL_PX_TIER1; baseAlpha = LIGHT_ALPHA_TIER1;
        }

        var mask = (typeof l.m === 'number') ? l.m : LIGHT_FULL_MASK;
        if (mask === 0) continue;

        var halfCell = cellPx >> 1;

        for (var bit = 0; bit < LIGHT_GRID_CELLS; bit++) {
            if ((mask & (1 << bit)) === 0) continue;
            var dx = (bit % LIGHT_GRID) - LIGHT_RADIUS;
            var dz = Math.floor(bit / LIGHT_GRID) - LIGHT_RADIUS;

            var px = Math.round(cx + dx * ppb);
            var pz = Math.round(cz + dz * ppb);

            var distSq = dx * dx + dz * dz;
            var falloff;
            if (distSq === 0) falloff = 1.00;
            else if (distSq === 1) falloff = 0.78;
            else if (distSq === 2) falloff = 0.55;
            else if (distSq === 4) falloff = 0.38;
            else if (distSq === 5) falloff = 0.28;
            else falloff = 0.15;

            var alpha = baseAlpha * falloff * intensity;
            if (alpha < 0.02) continue;

            ctx.fillStyle = 'rgba(255, 232, 148, ' + alpha.toFixed(3) + ')';
            ctx.fillRect(px - halfCell, pz - halfCell, cellPx, cellPx);
        }
    }

    ctx.globalCompositeOperation = 'source-over';
}

window.renderNightLights = renderNightLights;

/* ============ LEGEND ============ */
function renderLegend() {
    var legend = document.getElementById('map-legend'); if (!legend) return;
    var countries = currentData && currentData.countries ? currentData.countries : [];
    if (countries.length === 0) { legend.innerHTML = ''; return; }
    legend.innerHTML = countries.map(function (c) {
        var capMark = c.capital ? ' 🏛️' : '';
        return '<div class="legend-item" data-country="' + escapeAttr(c.name) + '"' +
            ' role="button" tabindex="0"' +
            ' aria-pressed="false"' +
            ' aria-label="Показать страну ' + escapeAttr(c.name) + ' на карте"' +
            ' onclick="highlightCountry(\'' + escapeAttr(c.name) + '\')"' +
            ' onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();highlightCountry(\'' + escapeAttr(c.name) + '\');}">' +
            '<span class="legend-color" style="background:' + getCountryColor(c) + '"></span>' +
            '<span>' + escapeHtml(c.name) + capMark + '</span></div>';
    }).join('');
}

function highlightCountry(name) {
    highlightedCountry = highlightedCountry === name ? null : name;
    document.querySelectorAll('.legend-item').forEach(function (el) {
        var on = el.dataset.country === highlightedCountry;
        el.classList.toggle('highlight', on);
        el.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (highlightedCountry) showDetails(highlightedCountry);
}

function showDetails(countryName) {
    var countries = currentData && currentData.countries ? currentData.countries : [];
    var c = countries.filter(function (x) { return x.name === countryName; })[0];
    if (!c) return;
    var dt = document.getElementById('detail-title'); if (dt) dt.textContent = '🏛️ ' + c.name;
    var content = document.getElementById('detail-content'); if (!content) return;
    var items = [
        { label: 'Лидер', value: c.owner || '?' },
        { label: 'Территория', value: (c.claims || 0) + ' / ' + (c.max_claims || '?') + ' чанков' },
        { label: 'Столица', value: c.capital ? (c.capital.chunk_x + ':' + c.capital.chunk_z) : 'не задана', cls: c.capital ? 'accent' : '' },
        { label: 'Рост 7д', value: (c.claims_delta_7d > 0 ? '+' : '') + (c.claims_delta_7d || 0), cls: c.claims_delta_7d > 0 ? 'success' : (c.claims_delta_7d < 0 ? 'danger' : '') },
        { label: 'Активность', value: c.activity || 0 },
        { label: 'Активных войн', value: c.active_wars || 0, cls: (c.active_wars || 0) > 0 ? 'danger' : '' },
        { label: 'Казна', value: formatMoney(c.bank || 0), cls: 'success' },
        { label: 'Долг', value: formatMoney(c.debt || 0), cls: (c.debt || 0) > 0 ? 'danger' : '' },
        { label: 'Энергия', value: (c.energy || 0).toFixed(1) + ' / ' + (c.max_energy || 0).toFixed(1), cls: 'warning' },
        { label: 'Регенерация', value: (c.regen || 0).toFixed(1) + '/час', cls: 'warning' },
        { label: 'Уровень ферм', value: c.farm_level || 0 },
        { label: 'Союзы', value: c.allies || 0 },
        { label: 'Пакты', value: c.pacts || 0 },
        { label: '🌾 Ферм', value: c.chunks_farm || 0 },
        { label: '⛏ Шахт', value: c.chunks_mining || 0 },
        { label: '⚔ Военных', value: c.chunks_military || 0 },
        { label: '💰 Торговых', value: c.chunks_trade || 0 }
    ];
    content.innerHTML = items.map(function (it) {
        return '<div class="detail-item"><div class="label">' + it.label + '</div>' +
            '<div class="value ' + (it.cls || '') + '">' + escapeHtml(String(it.value)) + '</div></div>';
    }).join('');
    var cd = document.getElementById('country-details');
    if (cd) { cd.style.display = 'block'; cd.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
}

/* ============ PLAYERS ============ */
function initPlayerControls() {
    var s = document.getElementById('player-search'); if (s) s.addEventListener('input', renderPlayers);
    var o = document.getElementById('player-online-only'); if (o) o.addEventListener('change', renderPlayers);
}

function renderPlayers() {
    var grid = document.getElementById('players-grid'), empty = document.getElementById('players-empty');
    if (!grid || !empty) return;
    var players = currentData && currentData.players ? currentData.players : null;
    if (!players || players.length === 0) { grid.innerHTML = ''; empty.style.display = 'block'; return; }
    empty.style.display = 'none';
    var q = (document.getElementById('player-search').value || '').trim().toLowerCase();
    var onlineOnly = document.getElementById('player-online-only').checked || false;
    var filtered = players.slice();
    if (q) filtered = filtered.filter(function (p) {
        return (p.name || '').toLowerCase().indexOf(q) !== -1 || (p.country || '').toLowerCase().indexOf(q) !== -1;
    });
    if (onlineOnly) filtered = filtered.filter(function (p) { return p.online; });
    filtered.sort(function (a, b) {
        if (!!b.online !== !!a.online) return b.online ? 1 : -1;
        return (b.playtime_seconds || 0) - (a.playtime_seconds || 0);
    });
    if (filtered.length === 0) { grid.innerHTML = '<div class="empty-hint" style="grid-column:1/-1;">Ничего не найдено.</div>'; return; }
    grid.innerHTML = filtered.map(renderPlayerCard).join('');
}

function renderPlayerCard(p) {
    var name = p.name || '?';
    var avatar = getHeadUrl(name, 64);
    var fallback = SKIN_API + '/avatar/Steve?size=64';
    var badge = '';
    if (p.country_role === 'leader') badge = '<div class="player-card-badge leader">Лидер</div>';
    else if (p.country_role === 'co_ruler') badge = '<div class="player-card-badge co-ruler">Co</div>';
    var pt = formatPlaytime(p.playtime_seconds);
    var money = p.balance != null ? formatMoney(p.balance) : null;
    var countryColor = p.country_color || '#8b91a6';
    return '<div class="player-card" onclick="openPlayer(\'' + escapeAttr(name) + '\')">' + badge +
        '<div class="player-card-avatar">' +
        '<img src="' + avatar + '" data-pname="' + escapeAttr(name) + '" onerror="this.onerror=null;this.src=\'' + fallback + '\'">' +
        '<div class="status-dot ' + (p.online ? 'online' : 'offline') + '"></div></div>' +
        '<div class="player-card-info">' +
        '<div class="player-card-name">' + escapeHtml(name) + '</div>' +
        '<div class="player-card-country">' + (p.country ? '<span class="country-tag" style="color:' + countryColor + ';">🏛️ ' + escapeHtml(p.country) + '</span>' : '<span class="no-country">Без страны</span>') + '</div>' +
        '<div class="player-card-meta">' +
        (money != null ? '<span class="money">💰 ' + money + '</span>' : '') +
        (pt ? '<span>⏱ ' + pt + '</span>' : '') + '</div></div></div>';
}

function openPlayer(name) {
    var players = currentData && currentData.players ? currentData.players : [];
    var p = players.filter(function (x) { return x.name === name; })[0];
    if (!p) return;
    setText('player-modal-name', name);
    var st = document.getElementById('player-modal-status');
    if (st) {
        st.textContent = p.online ? '● Онлайн' : '○ Оффлайн';
        st.className = 'player-modal-status ' + (p.online ? 'online' : 'offline');
    }
    var acc = [];
    if (p.uuid) acc.push({ label: 'UUID', value: shortenUuid(p.uuid), copy: p.uuid, icon: 'key' });
    if (p.first_seen) acc.push({ label: 'Первый вход', value: timeAgo(p.first_seen), icon: 'clock' });
    if (p.last_seen) acc.push({ label: 'Был в игре', value: timeAgo(p.last_seen), icon: 'time' });
    if (p.playtime_seconds != null) acc.push({ label: 'Время в игре', value: formatPlaytime(p.playtime_seconds), icon: 'clock' });

    var eco = [];
    if (p.balance != null) eco.push({ label: 'Баланс', value: formatMoney(p.balance), cls: 'success', icon: 'money' });
    if (p.job) eco.push({ label: 'Профессия', value: p.job + (p.job_level ? ' (ур. ' + p.job_level + ')' : ''), icon: 'hammer' });
    if (p.kills != null || p.deaths != null) {
        var k = p.kills || 0, d = p.deaths || 0;
        eco.push({ label: 'Убийств', value: k, icon: 'sword' });
        eco.push({ label: 'Смертей', value: d, icon: 'skull' });
        eco.push({ label: 'K/D', value: d > 0 ? (k / d).toFixed(2) : k, icon: 'target' });
    }

    var cR = [];
    if (p.country) {
        cR.push({ label: 'Название', value: p.country, cls: 'accent', copy: p.country, icon: 'flag' });
        if (p.country_role) cR.push({ label: 'Роль', value: p.country_role === 'leader' ? 'Лидер' : p.country_role === 'co_ruler' ? 'Соправитель' : p.country_role, icon: 'crown' });
        var cd = (currentData.countries || []).filter(function (c) { return c.name === p.country; })[0];
        if (cd) {
            if (cd.bank != null) cR.push({ label: 'Казна страны', value: formatMoney(cd.bank), icon: 'bank' });
            if (cd.claims != null) cR.push({ label: 'Территория', value: cd.claims + ' чанков', icon: 'grid' });
            if (cd.capital) cR.push({ label: 'Столица', value: cd.capital.chunk_x + ':' + cd.capital.chunk_z, cls: 'accent', icon: 'landmark' });
            if (cd.activity != null) cR.push({ label: 'Активность', value: cd.activity, icon: 'chart' });
        }
    } else cR.push({ label: 'Страна', value: 'Нет', icon: 'flag' });

    var aR = [];
    if (p.energy != null) aR.push({ label: 'Энергия', value: p.energy.toFixed(1) + (p.max_energy != null ? ' / ' + p.max_energy.toFixed(1) : ''), cls: 'warning', icon: 'bolt' });
    if (p.achievements_count != null) aR.push({ label: 'Достижений', value: p.achievements_count, icon: 'trophy' });
    if (p.position) {
        var staleNote = p.position.stale ? ' §7(последняя)' : '';
        aR.push({ label: 'Локация', value: Math.round(p.position.x) + ', ' + Math.round(p.position.y || 0) + ', ' + Math.round(p.position.z) + staleNote, icon: 'map-pin' });
    }

    var panel = document.getElementById('player-modal-panels');
    if (panel) panel.innerHTML = renderPanel('Учётная запись', acc) + renderPanel('Экономика', eco) + renderPanel('Страна', cR) + renderPanel('Активность', aR);

    var actions = [];
    if (p.country) actions.push('<button class="player-modal-btn" onclick="gotoCountry(\'' + escapeAttr(p.country) + '\')">🏛️ Перейти к стране</button>');
    if (p.position) actions.push('<button class="player-modal-btn" onclick="gotoPlayerOnMap(\'' + escapeAttr(name) + '\')">🗺️ На карте</button>');
    actions.push('<button class="player-modal-btn" onclick="copyToClipboardSafe(\'' + escapeAttr(name) + '\')">📋 Скопировать ник</button>');
    var ab = document.getElementById('player-modal-actions'); if (ab) ab.innerHTML = actions.join('');

    openPlayerModal();
    setTimeout(function () { initSkinViewer(name, p.uuid); }, 60);
}

function panelIconHtml(name, size) {
    if (!name || !window.PanelIcons || typeof window.PanelIcons.svg !== 'function') return '';
    return window.PanelIcons.svg(name, size || 14) || '';
}

function renderPanel(title, rows) {
    var valid = (rows || []).filter(function (r) { return r.value !== undefined && r.value !== null && r.value !== ''; });
    if (valid.length === 0) return '';
    return '<div class="player-panel"><div class="player-panel-title">' + escapeHtml(title) + '</div>' +
        valid.map(function (r) {
            var cp = r.copy ? '<button class="player-copy-btn" onclick="copyToClipboardSafe(\'' + escapeAttr(r.copy) + '\')">📋</button>' : '';
            /* v6.2: SVG вставляем сразу, без 40-мс задержки MutationObserver'а */
            return '<div class="player-panel-row"><div class="row-label">' + panelIconHtml(r.icon, 14) + escapeHtml(r.label) + '</div>' +
                '<div class="row-value ' + (r.cls || '') + '">' + escapeHtml(String(r.value)) + '</div>' + cp + '</div>';
        }).join('') + '</div>';
}

/* ============ 3D VIEWER ============ */
function resolveSkinUrl(name, uuid) {
    if (localSkinCache.has(name)) return LOCAL_SKIN_DIR + encodeURIComponent(name) + '.png';
    if (uuid) return CRAFATAR + '/skins/' + uuid.replace(/-/g, '') + '?default=MHF_Steve';
    return CRAFATAR + '/skins/' + STEVE_UUID + '?default=MHF_Steve';
}
function isLocalUrl(url) { return url.indexOf(LOCAL_SKIN_DIR) === 0 || url.indexOf('data:') === 0; }

function initSkinViewer(name, uuid) {
    var wrap = document.getElementById('player-viewer-wrap'); if (!wrap) return;
    if (currentSkinViewer) { try { currentSkinViewer.dispose(); } catch (e) {} currentSkinViewer = null; }
    var loading = document.getElementById('skin-loading');
    if (loading) { loading.classList.remove('hidden'); loading.innerHTML = '<div class="spinner"></div><div>Загрузка скина...</div>'; }
    if (typeof SkinViewer3D === 'undefined') {
        if (loading) loading.innerHTML = '<div style="padding:20px;color:#ef4444;">skin3d.js не подключён</div>';
        return;
    }
    var url = resolveSkinUrl(name, uuid);
    var img = new Image();
    if (!isLocalUrl(url)) img.crossOrigin = 'anonymous';
    img.onload = function () {
        try {
            var state = SkinViewer3D.build(img, name, wrap);
            state.autoRotate = !rotatePaused;
            currentSkinViewer = state;
            bindSkinControls(state);
            if (loading) loading.classList.add('hidden');
        } catch (err) {
            if (loading) loading.innerHTML = '<div style="padding:20px;color:#ef4444;">Ошибка: ' + escapeHtml(err.message) + '</div>';
        }
    };
    img.onerror = function () { if (loading) loading.innerHTML = '<div style="padding:20px;color:#ef4444;text-align:center;">Скин не загрузился</div>'; };
    img.src = url;
}

function bindSkinControls(state) {
    var sc = state.scene, drag = false, lx = 0, ly = 0;
    sc.addEventListener('mousedown', function (e) { drag = true; lx = e.clientX; ly = e.clientY; sc.style.cursor = 'grabbing'; e.preventDefault(); });
    window.addEventListener('mousemove', function (e) {
        if (!drag || currentSkinViewer !== state) return;
        state.rotation += (e.clientX - lx) * 0.7;
        state.rotationX += (e.clientY - ly) * 0.3;
        if (state.rotationX > 30) state.rotationX = 30;
        if (state.rotationX < -30) state.rotationX = -30;
        lx = e.clientX; ly = e.clientY;
        state.apply();
    });
    window.addEventListener('mouseup', function () { if (drag) { drag = false; sc.style.cursor = 'grab'; } });
}

/* ============ NAV ============ */
function gotoCountry(name) {
    closePlayerModal();
    document.querySelectorAll('.main-nav .nav-btn').forEach(function (b) { b.classList.remove('active'); });
    var ov = document.querySelector('.main-nav .nav-btn[data-tab="overview"]'); if (ov) ov.classList.add('active');
    document.querySelectorAll('.tab-content').forEach(function (c) { c.classList.remove('active'); });
    var t = document.getElementById('tab-overview'); if (t) t.classList.add('active');
    highlightCountry(name); showDetails(name);
}

function gotoPlayerOnMap(name) {
    var players = currentData && currentData.players ? currentData.players : [];
    var p = players.filter(function (x) { return x.name === name; })[0];
    if (!p || !p.position || !currentData.map_meta) return;
    closePlayerModal();
    document.querySelectorAll('.main-nav .nav-btn').forEach(function (b) { b.classList.remove('active'); });
    var mp = document.querySelector('.main-nav .nav-btn[data-tab="map"]'); if (mp) mp.classList.add('active');
    document.querySelectorAll('.tab-content').forEach(function (c) { c.classList.remove('active'); });
    var t = document.getElementById('tab-map'); if (t) t.classList.add('active');
    setTimeout(function () {
        if (!mapReady) return;
        var pt = worldToImagePx(p.position.x, p.position.z, currentData.map_meta);
        var vp = document.getElementById('map-viewport');
        mapZoom = 1.5;
        mapOffsetX = vp.clientWidth / 2 - pt.px * mapZoom;
        mapOffsetY = vp.clientHeight / 2 - pt.pz * mapZoom;
        applyMapTransform();
    }, 80);
}

function copyToClipboardSafe(text) { copyToClipboard(text).then(function (ok) { if (ok) showToast('✓ Скопировано: ' + text); }); }

/* ============ BONUS ============ */
function renderBonus() {
    if (!currentData) return;
    var jp = currentData.jackpot;
    var jpEl = document.getElementById('panel-jackpot');
    if (jpEl) {
        if (jp != null && jp > 0) { jpEl.style.display = 'block'; setText('jackpot-value', formatMoney(jp)); }
        else jpEl.style.display = 'none';
    }
    var ev = currentData.events || [];
    var ep = document.getElementById('panel-events');
    if (ep) {
        if (ev.length > 0) {
            ep.style.display = 'block';
            document.getElementById('events-list').innerHTML = ev.map(function (e) {
                return '<div class="event-item ' + (e.type === 'negative' ? 'negative' : 'positive') + '"><div><div class="name">' + escapeHtml(e.name || e.id || '?') + '</div><div class="desc">' + escapeHtml(e.description || '') + '</div></div></div>';
            }).join('');
        } else ep.style.display = 'none';
    }
    var wr = currentData.wars || [];
    var wp = document.getElementById('panel-wars');
    if (wp) {
        if (wr.length > 0) {
            wp.style.display = 'block';
            document.getElementById('wars-list').innerHTML = wr.map(function (w) {
                return '<div class="war-item"><div><div class="name">' + escapeHtml(w.attacker) + ' ⚔ ' + escapeHtml(w.defender) + '</div><div class="desc">С ' + formatDate(w.started_at) + '</div></div></div>';
            }).join('');
        } else wp.style.display = 'none';
    }
    var pk = currentData.top_poker || [];
    var pp = document.getElementById('panel-poker');
    if (pp) {
        if (pk.length > 0) {
            pp.style.display = 'block';
            document.getElementById('poker-body').innerHTML = pk.map(function (p, i) {
                return '<tr><td class="rank">#' + (i + 1) + '</td><td class="name">' + escapeHtml(p.name || '?') + '</td><td class="' + (p.profit >= 0 ? 'money' : '') + '">' + (p.profit >= 0 ? '+' : '') + formatMoney(p.profit || 0) + '</td><td>' + (p.hands || 0) + '</td></tr>';
            }).join('');
        } else pp.style.display = 'none';
    }
    var bn = currentData.bounties || [];
    var bp = document.getElementById('panel-bounties');
    if (bp) {
        if (bn.length > 0) {
            bp.style.display = 'block';
            document.getElementById('bounties-list').innerHTML = bn.map(function (b) {
                return '<div class="bounty-item"><div><div class="name">' + escapeHtml(b.target || '?') + '</div><div class="desc">Награда: ' + formatMoney(b.amount || 0) + '</div></div></div>';
            }).join('');
        } else bp.style.display = 'none';
    }
    var any = (jp > 0) || ev.length > 0 || wr.length > 0 || pk.length > 0 || bn.length > 0;
    var be = document.getElementById('panel-bonus-empty'); if (be) be.style.display = any ? 'none' : 'block';
}

/* ============ COPY / TOAST ============ */
function initCommandCopy() {
    document.body.addEventListener('click', function (e) {
        var t = e.target.closest('code[data-copy]'); if (!t) return;
        e.preventDefault();
        var text = t.getAttribute('data-copy'); if (!text) return;
        copyToClipboard(text).then(function (ok) { if (ok) showToast('✓ Скопировано: ' + text); });
    });
}
function copyToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
        return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return fallbackCopy(text); });
    }
    return Promise.resolve(fallbackCopy(text));
}
function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px';
    document.body.appendChild(ta); ta.select();
    var ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta); return ok;
}
var toastTimer = null;
function showToast(msg) {
    var t = document.getElementById('toast'); if (!t) return;
    t.textContent = msg; t.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 1600);
}

/* ============ GUIDE NAV (v5.9) ============ */

/**
 * v5.9: поиск секций идёт под #tab-guide (устойчиво к обоим вариантам
 * разметки). Старые <a> удаляются перед добавлением новых.
 */
function initGuideNav() {
    var nav = document.getElementById('guide-nav');
    if (!nav) {
        console.warn('[Guide] #guide-nav не найден в DOM');
        return;
    }

    nav.querySelectorAll('a').forEach(function (a) { a.remove(); });

    var sections = document.querySelectorAll('#tab-guide .guide-section');
    console.log('[Guide] Найдено секций для nav: ' + sections.length);
    if (sections.length === 0) {
        console.warn('[Guide] Нет .guide-section в #tab-guide.');
        return;
    }

    var added = 0;
    sections.forEach(function (section) {
        var h2 = section.querySelector('h2[data-guide-title]');
        if (!h2) return;
        if (!section.id) {
            console.warn('[Guide] У секции нет id: ' + h2.textContent);
            return;
        }
        var a = document.createElement('a');
        a.href = '#' + section.id;
        a.textContent = h2.textContent.trim();
        a.dataset.target = section.id;
        nav.appendChild(a);
        added++;
    });

    var links = nav.querySelectorAll('a');
    if (links.length === 0) return;

    var obs = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
            if (e.isIntersecting) {
                links.forEach(function (a) {
                    a.classList.toggle('active', a.dataset.target === e.target.id);
                });
            }
        });
    }, { rootMargin: '-30% 0px -60% 0px', threshold: 0 });
    sections.forEach(function (s) { obs.observe(s); });

    links.forEach(function (a) {
        a.addEventListener('click', function (e) {
            e.preventDefault();
            var el = document.getElementById(a.dataset.target);
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
    });

    console.log('[Guide] Nav готов: добавлено ссылок ' + added);
}

window.initGuideNav = initGuideNav;

/* ============ COMMANDS (v2: категории) ============ */

/* Порядок категорий = порядок групп на странице. */
var CMD_CATEGORIES = [
    { key: 'country',   label: '🏛️ Страна и власть' },
    { key: 'territory', label: '🗺️ Территория' },
    { key: 'energy',    label: '⚡ Энергия и наука' },
    { key: 'diplomacy', label: '🤝 Дипломатия и войны' },
    { key: 'economy',   label: '💰 Экономика и казна' },
    { key: 'market',    label: '🏪 Рынок и аукцион' },
    { key: 'bounty',    label: '💀 Наёмники' },
    { key: 'casino',    label: '🎰 Казино' },
    { key: 'quests',    label: '📜 Квесты' },
    { key: 'daily',     label: '🎁 Ежедневные награды' },
    { key: 'menu',      label: '🚪 Меню и телепорты' },
    { key: 'chat',      label: '💬 Чат и скины' },
    { key: 'admin',     label: '🛠 Админ-команды' }
];

var COMMANDS = [
    /* --- Страна и власть (Sovereignty) --- */
    { cmd: '/c', cat: 'country', desc: 'Меню страны (алиасы /country, /sov, /state)', plugin: 'Sovereignty' },
    { cmd: '/c create МояСтрана', cat: 'country', desc: 'Создать страну', plugin: 'Sovereignty' },
    { cmd: '/c rename НовоеИмя', cat: 'country', desc: 'Переименовать страну', plugin: 'Sovereignty' },
    { cmd: '/c info', cat: 'country', desc: 'Инфо о стране: чанки, энергия, казна, долг', plugin: 'Sovereignty' },
    { cmd: '/c info Steve', cat: 'country', desc: 'Инфо о чужой стране', plugin: 'Sovereignty' },
    { cmd: '/c list', cat: 'country', desc: 'Список стран', plugin: 'Sovereignty' },
    { cmd: '/c top claims', cat: 'country', desc: 'Топ стран (bank / energy)', plugin: 'Sovereignty' },
    { cmd: '/c capital set', cat: 'country', desc: 'Установить столицу', plugin: 'Sovereignty' },
    { cmd: '/c capital info', cat: 'country', desc: 'Инфо о столице', plugin: 'Sovereignty' },
    { cmd: '/c capital remove', cat: 'country', desc: 'Снять столицу', plugin: 'Sovereignty' },
    { cmd: '/c roles', cat: 'country', desc: 'Состав страны и роли', plugin: 'Sovereignty' },
    { cmd: '/c setrole Steve treasurer', cat: 'country', desc: 'Выдать роль (co_ruler, treasurer, knight…)', plugin: 'Sovereignty' },
    { cmd: '/c invite Steve knight', cat: 'country', desc: 'Пригласить игрока (роль по умолчанию resident)', plugin: 'Sovereignty' },
    { cmd: '/c accept', cat: 'country', desc: 'Принять приглашение', plugin: 'Sovereignty' },
    { cmd: '/c decline', cat: 'country', desc: 'Отклонить приглашение', plugin: 'Sovereignty' },
    { cmd: '/c kick Steve', cat: 'country', desc: 'Исключить из страны', plugin: 'Sovereignty' },
    { cmd: '/c abdicate Steve', cat: 'country', desc: 'Передать престол (подтверждение «да»)', plugin: 'Sovereignty' },
    { cmd: '/c achievements', cat: 'country', desc: '15 достижений страны', plugin: 'Sovereignty' },
    { cmd: '/c empire', cat: 'country', desc: 'Титул и косметика (алиас /c title)', plugin: 'Sovereignty' },
    { cmd: '/c rift enter', cat: 'country', desc: 'Войти в Разлом (leave / status)', plugin: 'Sovereignty' },

    /* --- Территория --- */
    { cmd: '/c claim', cat: 'territory', desc: 'Захватить чанк (2 энергии)', plugin: 'Sovereignty' },
    { cmd: '/c unclaim', cat: 'territory', desc: 'Освободить чанк', plugin: 'Sovereignty' },
    { cmd: '/c autoclaim', cat: 'territory', desc: 'Автозахват при перемещении (тумблер)', plugin: 'Sovereignty' },
    { cmd: '/c seechunk', cat: 'territory', desc: 'Границы чанка', plugin: 'Sovereignty' },
    { cmd: '/c map', cat: 'territory', desc: 'ASCII-карта, радиус 7 чанков', plugin: 'Sovereignty' },
    { cmd: '/c unstuck', cat: 'territory', desc: 'Выброс с чужой территории (50–100 блоков)', plugin: 'Sovereignty' },
    { cmd: '/c chunkupgrade', cat: 'territory', desc: 'Тип чанка, щит и освобождение', plugin: 'Sovereignty' },

    /* --- Энергия и наука --- */
    { cmd: '/c buyenergy 50', cat: 'energy', desc: 'Купить энергию (1000 за единицу)', plugin: 'Sovereignty' },
    { cmd: '/c boost', cat: 'energy', desc: 'Буст регена: 5000, +2/час на час', plugin: 'Sovereignty' },
    { cmd: '/c miningboost', cat: 'energy', desc: 'Горный буст: HASTE на 900 с + 60 с/чанк', plugin: 'Sovereignty' },
    { cmd: '/c upgrade', cat: 'energy', desc: 'Прокачка: энергия, реген, чанки, фермы', plugin: 'Sovereignty' },
    { cmd: '/c research', cat: 'energy', desc: '8 технологий за очки науки', plugin: 'Sovereignty' },

    /* --- Дипломатия и войны --- */
    { cmd: '/c ally Steve', cat: 'diplomacy', desc: 'Предложить союз', plugin: 'Sovereignty' },
    { cmd: '/c enemy Steve', cat: 'diplomacy', desc: 'Объявить войну', plugin: 'Sovereignty' },
    { cmd: '/c neutral Steve', cat: 'diplomacy', desc: 'Нейтралитет', plugin: 'Sovereignty' },
    { cmd: '/c pact trade Steve', cat: 'diplomacy', desc: 'Пакт: trade, military, defense, nonaggression', plugin: 'Sovereignty' },
    { cmd: '/c surrender', cat: 'diplomacy', desc: 'Капитулировать (репарации 20%)', plugin: 'Sovereignty' },
    { cmd: '/c court file Steve гриферство', cat: 'diplomacy', desc: 'Жалоба в международный суд', plugin: 'Sovereignty' },

    /* --- Экономика и казна --- */
    { cmd: '/bal', cat: 'economy', desc: 'Баланс', plugin: 'EssentialsX' },
    { cmd: '/pay Steve 1000', cat: 'economy', desc: 'Перевод игроку', plugin: 'EssentialsX' },
    { cmd: '/c bank deposit 5000', cat: 'economy', desc: 'Внести в казну (или all)', plugin: 'Sovereignty' },
    { cmd: '/c bank withdraw 2500', cat: 'economy', desc: 'Снять из казны (право manage_bank)', plugin: 'Sovereignty' },
    { cmd: '/c tax info', cat: 'economy', desc: 'Подушный налог и долги', plugin: 'Sovereignty' },
    { cmd: '/c tax set 250', cat: 'economy', desc: 'Ставка подушного налога', plugin: 'Sovereignty' },
    { cmd: '/c tax pay', cat: 'economy', desc: 'Оплатить свой налоговый долг', plugin: 'Sovereignty' },
    { cmd: '/tax', cat: 'economy', desc: 'GUI налогов страны (каждые 5 игровых дней)', plugin: 'TaxCollectorV3' },
    { cmd: '/tax pay', cat: 'economy', desc: 'Погасить долг страны', plugin: 'TaxCollectorV3' },
    { cmd: '/tax debts', cat: 'economy', desc: 'Долги и просрочки', plugin: 'TaxCollectorV3' },

    /* --- Рынок и аукцион --- */
    { cmd: '/shop', cat: 'market', desc: 'Рынок игроков', plugin: 'MarketGUI' },
    { cmd: '/shop add DIAMOND 5', cat: 'market', desc: 'Лот за предметы (5 DIAMOND)', plugin: 'MarketGUI' },
    { cmd: '/shop add money 500', cat: 'market', desc: 'Лот за деньги', plugin: 'MarketGUI' },
    { cmd: '/shop add DIAMOND 5 money 500', cat: 'market', desc: 'Смешанная цена', plugin: 'MarketGUI' },
    { cmd: '/shop add money 500 for Steve', cat: 'market', desc: 'Личный лот для игрока', plugin: 'MarketGUI' },
    { cmd: '/shop sell', cat: 'market', desc: 'Мои лоты: снять с продажи', plugin: 'MarketGUI' },
    { cmd: '/shop order DIAMOND 64 10', cat: 'market', desc: 'Заказ «куплю 64 по 10»', plugin: 'MarketGUI' },
    { cmd: '/shop orders', cat: 'market', desc: 'Список заказов рынка', plugin: 'MarketGUI' },
    { cmd: '/auc', cat: 'market', desc: 'Аукцион', plugin: 'AuctionHouse' },
    { cmd: '/auc add 1000 60', cat: 'market', desc: 'Лот за 1000 монет на 60 минут', plugin: 'AuctionHouse' },
    { cmd: '/auc add 1000 60 buyout 5000', cat: 'market', desc: 'Лот с ценой мгновенного выкупа', plugin: 'AuctionHouse' },
    { cmd: '/auc add 1000 60 category weapons', cat: 'market', desc: 'Лот с явной категорией', plugin: 'AuctionHouse' },
    { cmd: '/auc add DIAMOND 32 60', cat: 'market', desc: 'Лот со ставками предметами', plugin: 'AuctionHouse' },
    { cmd: '/auc bid 12 1500', cat: 'market', desc: 'Денежная ставка', plugin: 'AuctionHouse' },
    { cmd: '/auc biditem 12 DIAMOND 64', cat: 'market', desc: 'Ставка предметами', plugin: 'AuctionHouse' },
    { cmd: '/auc buy 12', cat: 'market', desc: 'Мгновенный выкуп по buyout', plugin: 'AuctionHouse' },
    { cmd: '/auc info 12', cat: 'market', desc: 'Детали лота', plugin: 'AuctionHouse' },
    { cmd: '/auc cancel 12', cat: 'market', desc: 'Отменить свой лот (только без ставок)', plugin: 'AuctionHouse' },

    /* --- Наёмники --- */
    { cmd: '/bounty', cat: 'bounty', desc: 'Меню наград (алиас /bounty menu)', plugin: 'Bounty' },
    { cmd: '/bounty Steve 5000', cat: 'bounty', desc: 'Назначить награду за голову', plugin: 'Bounty' },
    { cmd: '/bounty list', cat: 'bounty', desc: 'Топ-10 целей по награде', plugin: 'Bounty' },
    { cmd: '/bounty remove Steve', cat: 'bounty', desc: 'Снять свою долю награды', plugin: 'Bounty' },

    /* --- Казино --- */
    { cmd: '/roll', cat: 'casino', desc: 'Казино: главное меню', plugin: 'RollGame' },
    { cmd: '/roll menu', cat: 'casino', desc: 'Список режимов (алиас games)', plugin: 'RollGame' },
    { cmd: '/roll classic', cat: 'casino', desc: 'Классика с общим банком (алиас roulette)', plugin: 'RollGame' },
    { cmd: '/roll bet 1000', cat: 'casino', desc: 'Ставка в текущем раунде классики', plugin: 'RollGame' },
    { cmd: '/roll raise 500', cat: 'casino', desc: 'Повысить ставку (алиас add)', plugin: 'RollGame' },
    { cmd: '/roll duel 5000', cat: 'casino', desc: 'Дуэль 1×1, выплата ×2', plugin: 'RollGame' },
    { cmd: '/roll crash 1000', cat: 'casino', desc: 'Crash: растущий множитель', plugin: 'RollGame' },
    { cmd: '/roll mines 1000 3 5', cat: 'casino', desc: 'Mines: ставка, мины, размер поля', plugin: 'RollGame' },
    { cmd: '/roll slots 1000', cat: 'casino', desc: 'Слоты — до ×200', plugin: 'RollGame' },
    { cmd: '/roll wheel 1000', cat: 'casino', desc: 'Колесо — до ×5', plugin: 'RollGame' },
    { cmd: '/roll stairs 1000', cat: 'casino', desc: 'Лестница — до ×42', plugin: 'RollGame' },
    { cmd: '/roll poker', cat: 'casino', desc: 'Покер: столы и лобби', plugin: 'RollGame' },
    { cmd: '/roll poker create 500', cat: 'casino', desc: 'Создать стол (бай-ин от 100)', plugin: 'RollGame' },
    { cmd: '/roll poker join 1', cat: 'casino', desc: 'Сесть за стол по id', plugin: 'RollGame' },
    { cmd: '/roll poker start', cat: 'casino', desc: 'Начать раздачу', plugin: 'RollGame' },
    { cmd: '/roll poker raise 200', cat: 'casino', desc: 'Повысить ставку в покере', plugin: 'RollGame' },
    { cmd: '/roll poker leave', cat: 'casino', desc: 'Выйти из-за стола (стек вернётся)', plugin: 'RollGame' },
    { cmd: '/roll poker top', cat: 'casino', desc: 'Недельный топ покера', plugin: 'RollGame' },
    { cmd: '/roll poker history', cat: 'casino', desc: 'История раздач', plugin: 'RollGame' },
    { cmd: '/roll stats', cat: 'casino', desc: 'Личная статистика', plugin: 'RollGame' },
    { cmd: '/roll jackpot', cat: 'casino', desc: 'Текущий джекпот', plugin: 'RollGame' },
    { cmd: '/roll top', cat: 'casino', desc: 'Рейтинг игроков', plugin: 'RollGame' },
    { cmd: '/roll info', cat: 'casino', desc: 'Справка по казино', plugin: 'RollGame' },

    /* --- Квесты --- */
    { cmd: '/quests', cat: 'quests', desc: 'Ежедневные квесты (алиасы /quest, /q)', plugin: 'QuestSystem' },
    { cmd: '/quests claim daily', cat: 'quests', desc: 'Забрать награды (all — все тиры)', plugin: 'QuestSystem' },
    { cmd: '/quests claim story', cat: 'quests', desc: 'Награда шага обучения', plugin: 'QuestSystem' },
    { cmd: '/quests tokens', cat: 'quests', desc: 'Баланс токенов', plugin: 'QuestSystem' },
    { cmd: '/quests shop', cat: 'quests', desc: 'Магазин токенов', plugin: 'QuestSystem' },
    { cmd: '/quests reroll daily', cat: 'quests', desc: 'Заменить квест (10 токенов)', plugin: 'QuestSystem' },
    { cmd: '/quests story', cat: 'quests', desc: 'Цепочка обучения (алиас tutorial)', plugin: 'QuestSystem' },
    { cmd: '/quests list daily', cat: 'quests', desc: 'Список квестов периода', plugin: 'QuestSystem' },
    { cmd: '/quests help', cat: 'quests', desc: 'Справка', plugin: 'QuestSystem' },

    /* --- Ежедневные награды --- */
    { cmd: '/daily', cat: 'daily', desc: 'Календарь наград (алиасы /reward, /claim)', plugin: 'DailyRewards' },
    { cmd: '/daily menu', cat: 'daily', desc: 'Тот же календарь', plugin: 'DailyRewards' },
    { cmd: '/daily top', cat: 'daily', desc: 'Топ-10 по стрику', plugin: 'DailyRewards' },

    /* --- Меню и телепорты --- */
    { cmd: '/menu', cat: 'menu', desc: 'Главное меню сервера (hub, menus, navigator)', plugin: 'ServerMenu' },
    { cmd: '/warp', cat: 'menu', desc: 'Список точек телепорта', plugin: 'ServerMenu' },
    { cmd: '/warp spawn', cat: 'menu', desc: 'Телепорт на точку', plugin: 'ServerMenu' },
    { cmd: '/spawn', cat: 'menu', desc: 'Телепорт на спавн', plugin: 'ServerMenu' },
    { cmd: '/market', cat: 'menu', desc: 'Телепорт к рынку', plugin: 'ServerMenu' },
    { cmd: '/casino', cat: 'menu', desc: 'Телепорт к казино (само казино — /roll)', plugin: 'ServerMenu' },
    { cmd: '/sethome', cat: 'menu', desc: 'Поставить точку дома', plugin: 'EssentialsX' },
    { cmd: '/home', cat: 'menu', desc: 'Телепорт домой', plugin: 'EssentialsX' },

    /* --- Чат и скины --- */
    { cmd: '/chatprefix', cat: 'chat', desc: 'Переключить метку страны в чате (алиас /cp)', plugin: 'ChatCountryPrefix' },
    { cmd: '/chatprefix off', cat: 'chat', desc: 'Скрыть метку страны', plugin: 'ChatCountryPrefix' },
    { cmd: '/skin Steve', cat: 'chat', desc: 'Установить скин', plugin: 'SkinsRestorer' },
    { cmd: '/skin clear', cat: 'chat', desc: 'Убрать скин', plugin: 'SkinsRestorer' },

    /* --- Админ-команды --- */
    { cmd: '/c reload', cat: 'admin', desc: 'Перезагрузить конфиг и кэши', plugin: 'Sovereignty' },
    { cmd: '/c admin giveenergy Steve 50', cat: 'admin', desc: 'Выдать энергию', plugin: 'Sovereignty' },
    { cmd: '/c admin removeenergy Steve 10', cat: 'admin', desc: 'Снять энергию', plugin: 'Sovereignty' },
    { cmd: '/c admin removechunk Steve', cat: 'admin', desc: 'Удалить чанки игрока', plugin: 'Sovereignty' },
    { cmd: '/c tax collect', cat: 'admin', desc: 'Принудительный сбор налога', plugin: 'Sovereignty' },
    { cmd: '/c court admin close 12', cat: 'admin', desc: 'Закрыть дело (cancel — отменить)', plugin: 'Sovereignty' },
    { cmd: '/c panel status', cat: 'admin', desc: 'Статус веб-панели', plugin: 'Sovereignty' },
    { cmd: '/c panel push', cat: 'admin', desc: 'Выгрузить данные панели', plugin: 'Sovereignty' },
    { cmd: '/c panel cache reset', cat: 'admin', desc: 'Сброс кэша карты', plugin: 'Sovereignty' },
    { cmd: '/c panel prerender 5', cat: 'admin', desc: 'Прогрузка карты (cancel — отмена)', plugin: 'Sovereignty' },
    { cmd: '/c panel skins upload Steve', cat: 'admin', desc: 'Загрузить скин на панель', plugin: 'Sovereignty' },
    { cmd: '/c event list', cat: 'admin', desc: 'Ивенты (start/stop rift)', plugin: 'Sovereignty' },
    { cmd: '/c spawn create Спавн 3', cat: 'admin', desc: 'Создать спавн-страну радиусом 3', plugin: 'Sovereignty' },
    { cmd: '/c spawn add Спавн', cat: 'admin', desc: 'Добавить текущий чанк в спавн', plugin: 'Sovereignty' },
    { cmd: '/c spawn list', cat: 'admin', desc: 'Список спавн-стран', plugin: 'Sovereignty' },
    { cmd: '/tax admin collect', cat: 'admin', desc: 'Собрать налог сейчас', plugin: 'TaxCollectorV3' },
    { cmd: '/tax admin info Steve', cat: 'admin', desc: 'Долг и просрочки игрока', plugin: 'TaxCollectorV3' },
    { cmd: '/tax admin clear Steve', cat: 'admin', desc: 'Обнулить долг и просрочки', plugin: 'TaxCollectorV3' },
    { cmd: '/quests admin reset Steve daily', cat: 'admin', desc: 'Сбросить период квестов', plugin: 'QuestSystem' },
    { cmd: '/quests admin tokens Steve add 10', cat: 'admin', desc: 'Изменить баланс токенов', plugin: 'QuestSystem' },
    { cmd: '/quests admin integrations', cat: 'admin', desc: 'Статус плагинов-источников', plugin: 'QuestSystem' },
    { cmd: '/menu reload', cat: 'admin', desc: 'Перечитать меню и точки', plugin: 'ServerMenu' },
    { cmd: '/shop reload', cat: 'admin', desc: 'Перечитать конфиг рынка', plugin: 'MarketGUI' },
    { cmd: '/roll finish', cat: 'admin', desc: 'Завершить текущую игру', plugin: 'RollGame' }
];

function renderCommand(c) {
    return '<div class="command-item"><div class="cmd-name"><code data-copy="' + escapeAttr(c.cmd) + '">' + escapeHtml(c.cmd) + '</code></div><div class="cmd-desc">' + escapeHtml(c.desc) + '</div><div class="cmd-plugin">' + escapeHtml(c.plugin) + '</div></div>';
}

function initCommandSearch() {
    var list = document.getElementById('commands-list');
    if (!list) return;

    var byCat = {};
    COMMANDS.forEach(function (c) {
        if (!byCat[c.cat]) byCat[c.cat] = [];
        byCat[c.cat].push(c);
    });

    var groupsHtml = '';
    var pillsHtml = '<button class="cmd-cat-pill active" type="button" data-cat="all">Все <span class="cnt">' + COMMANDS.length + '</span></button>';
    CMD_CATEGORIES.forEach(function (cat) {
        var items = byCat[cat.key] || [];
        if (!items.length) return;
        pillsHtml += '<button class="cmd-cat-pill" type="button" data-cat="' + cat.key + '">' +
            escapeHtml(cat.label) + ' <span class="cnt">' + items.length + '</span></button>';
        groupsHtml += '<section class="cmd-cat-block" data-cat="' + cat.key + '">' +
            '<h3 class="cmd-cat-title">' + escapeHtml(cat.label) + ' <span class="cnt">' + items.length + '</span></h3>' +
            '<div class="commands-list">' + items.map(renderCommand).join('') + '</div>' +
            '</section>';
    });
    groupsHtml += '<div class="cmd-empty hidden" id="cmd-empty">Ничего не найдено — попробуй другой запрос или категорию.</div>';
    list.innerHTML = groupsHtml;

    var pills = document.getElementById('cmd-cats');
    if (pills) pills.innerHTML = pillsHtml;

    var inp = document.getElementById('cmd-search');
    var activeCat = 'all';

    function applyFilter() {
        var q = inp ? inp.value.trim().toLowerCase() : '';
        var shown = 0;
        list.querySelectorAll('.cmd-cat-block').forEach(function (block) {
            var visible = 0;
            block.querySelectorAll('.command-item').forEach(function (item) {
                var matchQ = !q || item.textContent.toLowerCase().indexOf(q) !== -1;
                var matchCat = activeCat === 'all' || block.dataset.cat === activeCat;
                var show = matchQ && matchCat;
                item.classList.toggle('hidden', !show);
                if (show) visible++;
            });
            block.classList.toggle('hidden', visible === 0);
            shown += visible;
        });
        var empty = document.getElementById('cmd-empty');
        if (empty) empty.classList.toggle('hidden', shown !== 0);
    }

    if (inp) inp.addEventListener('input', applyFilter);
    if (pills) pills.addEventListener('click', function (e) {
        var btn = e.target.closest('.cmd-cat-pill');
        if (!btn) return;
        activeCat = btn.dataset.cat || 'all';
        pills.querySelectorAll('.cmd-cat-pill').forEach(function (b) {
            b.classList.toggle('active', b === btn);
        });
        applyFilter();
    });

    applyFilter();
}

/* ============ UTILS ============ */
function formatMoney(a) {
    if (a == null) return '0';
    if (Math.abs(a) >= 1000000) return (a / 1000000).toFixed(2) + 'M';
    if (Math.abs(a) >= 1000) return (a / 1000).toFixed(1) + 'k';
    return Math.round(a).toString();
}
function formatPlaytime(s) {
    if (s == null || s <= 0) return '';
    var d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    if (d > 0) return h > 0 ? d + 'д ' + h + 'ч' : d + 'д';
    if (h > 0) return m > 0 ? h + 'ч ' + m + 'м' : h + 'ч';
    if (m > 0) return m + 'м';
    return (s % 60) + 'с';
}
function timeAgo(ts) {
    if (!ts) return '—';
    var s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return 'только что';
    var m = Math.floor(s / 60); if (m < 60) return m + ' мин назад';
    var h = Math.floor(m / 60); if (h < 24) return h + ' ч назад';
    var d = Math.floor(h / 24); if (d < 30) return d + ' дн назад';
    return Math.floor(d / 30) + ' мес назад';
}
function formatDate(ts) { return ts ? new Date(ts).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'; }
function shortenUuid(u) { return !u ? '—' : (u.length > 13 ? u.substring(0, 8) + '…' : u); }
function escapeHtml(s) { if (s == null) return ''; var d = document.createElement('div'); d.textContent = String(s); return d.innerHTML; }
function escapeAttr(s) { return s == null ? '' : String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
var MAP_SYMBOL_LEGEND_KEY = 'map-symbol-legend-open';

/**
 * Инициализирует сворачивание легенды символов карты.
 * Работает идемпотентно — повторный вызов не создаёт дубликатов
 * обработчиков.
 */
function initMapSymbolLegend() {
    var panel = document.getElementById('map-symbol-legend');
    if (!panel) return;
    var header = document.getElementById('map-symbol-legend-header');
    var toggle = document.getElementById('map-symbol-legend-toggle');
    var body = document.getElementById('map-symbol-legend-body');
    if (!header || !body) return;

    // Если уже инициализировано — не дублируем обработчики.
    if (panel.dataset.legendInit === '1') return;
    panel.dataset.legendInit = '1';

    var stored = null;
    try { stored = localStorage.getItem(MAP_SYMBOL_LEGEND_KEY); } catch (e) {}
    var open = stored === null ? true : stored === 'true';
    applyOpen(open);

    function applyOpen(isOpen) {
        body.style.display = isOpen ? '' : 'none';
        panel.classList.toggle('collapsed', !isOpen);
        // Каретка — SVG, поворачиваем через класс: textContent ▾/▸
        // перехватывал EMOJI_MAP из perf-bundle и подменял иконкой.
        if (toggle) toggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    }

    function toggleOpen() {
        open = !open;
        try { localStorage.setItem(MAP_SYMBOL_LEGEND_KEY, String(open)); } catch (e) {}
        applyOpen(open);
    }

    header.addEventListener('click', function (e) {
        // Клик по кнопке-переключателю внутри header тоже работает,
        // но не вызываем двойной toggle.
        if (e.target === toggle) return;
        toggleOpen();
    });
    if (toggle) {
        toggle.addEventListener('click', function (e) {
            e.stopPropagation();
            toggleOpen();
        });
    }
}

window.initMapSymbolLegend = initMapSymbolLegend;