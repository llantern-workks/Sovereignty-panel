/* ============================================================
   SOVEREIGNTY PANEL · ONLINE-HISTORY.JS v1.0
   ============================================================
   Локальная история онлайна без бэкенда.

   Плагин отдаёт только скользящее окно 24 ч (`online_history`),
   поэтому всё, что старше, теряется при следующем экспорте.
   Модуль складывает наблюдения в localStorage и держит 7 дней:

     • каждый экспорт плагина (раз в 5 мин) разбирается на 5-минутные
       корзины и сливается с уже накопленным — повторный разбор тех же
       точек идемпотентен;
     • текущее значение `online_players` пишется с меткой `updated_at`;
     • старше 7 дней корзины удаляются.

   Публичный API (window.OnlineHistory):
     record(history, updatedAt, onlineNow) — слить снапшот в хранилище
     getSeries('24h' | '7d')              — точки {ts, count} для графика
     clear()                              — сбросить накопленное

   Подключать до sparkline.js: он читает getSeries().
   ============================================================ */
(function () {
'use strict';

var KEY = 'panel_online_series_v1';
var BUCKET_MS = 5 * 60 * 1000;
var RETAIN_MS = 7 * 24 * 60 * 60 * 1000;
var MAX_BUCKETS = Math.ceil(RETAIN_MS / BUCKET_MS);
/* app.js обновляет currentData раз в 5 минут и не шлёт событий,
   поэтому просто сверяем updated_at — это дешевле, чем следить
   за мутацией глобала. 3 с: точка попадает в историю почти сразу
   после первой загрузки данных. */
var POLL_MS = 3000;
var SAVE_THROTTLE_MS = 20000;

var buckets = null;
var serverHistory = [];
var lastUpdatedAt = 0;
var lastSaveAt = 0;
var dirty = false;

function readStorage() {
    try {
        var raw = localStorage.getItem(KEY);
        if (!raw) return [];
        var parsed = JSON.parse(raw);
        if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.d)) return [];
        return parsed.d;
    } catch (e) {
        return [];
    }
}

function load() {
    buckets = new Map();
    var rows = readStorage();
    var edge = Date.now() - RETAIN_MS;
    for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        if (!row || row.length < 3) continue;
        var bucket = row[0], sum = row[1], n = row[2];
        if (bucket * BUCKET_MS < edge) continue;
        buckets.set(bucket, { sum: sum, n: n });
    }
    prune();
}

function prune() {
    if (!buckets) return;
    var edge = Math.floor((Date.now() - RETAIN_MS) / BUCKET_MS);
    var stale = [];
    buckets.forEach(function (v, k) { if (k < edge) stale.push(k); });
    for (var i = 0; i < stale.length; i++) { buckets.delete(stale[i]); dirty = true; }
    while (buckets.size > MAX_BUCKETS) {
        var oldest = Infinity;
        buckets.forEach(function (v, k) { if (k < oldest) oldest = k; });
        buckets.delete(oldest);
        dirty = true;
    }
}

function addPoint(ts, count) {
    if (!isFinite(ts) || ts <= 0) return;
    if (!isFinite(count) || count < 0) return;
    var bucket = Math.floor(ts / BUCKET_MS);
    var cell = buckets.get(bucket);
    if (cell) {
        cell.sum += count;
        cell.n++;
    } else {
        buckets.set(bucket, { sum: count, n: 1 });
        dirty = true;
        return;
    }
    dirty = true;
}

function save(force) {
    if (!dirty) return;
    var now = Date.now();
    if (!force && now - lastSaveAt < SAVE_THROTTLE_MS) return;
    lastSaveAt = now;
    dirty = false;
    var rows = [];
    buckets.forEach(function (v, k) { rows.push([k, v.sum, v.n]); });
    rows.sort(function (a, b) { return a[0] - b[0]; });
    try {
        localStorage.setItem(KEY, JSON.stringify({ v: 1, d: rows }));
    } catch (e) {
        /* Переполнение квоты: выбрасываем старейшую половину и пробуем ещё раз. */
        try {
            var cut = Math.floor(rows.length / 2);
            localStorage.setItem(KEY, JSON.stringify({ v: 1, d: rows.slice(cut) }));
        } catch (e2) { /* хранилище недоступно — работаем только в памяти */ }
    }
}

/* Разбирает снапшот плагина: массив {ts, count} либо {time, players}. */
function mergeServerHistory(history) {
    if (!Array.isArray(history) || history.length === 0) return;
    serverHistory = history;
    for (var i = 0; i < history.length; i++) {
        var item = history[i];
        if (!item) continue;
        var ts = item.ts != null ? item.ts : item.time;
        var count = item.count != null ? item.count : item.players;
        addPoint(Number(ts), Number(count));
    }
}

function aggregate(rangeMs, bucketMs) {
    var edge = Date.now() - rangeMs;
    var groups = new Map();
    buckets.forEach(function (v, k) {
        var ts = (k + 1) * BUCKET_MS;
        if (ts < edge) return;
        var g = Math.floor(ts / bucketMs);
        var cell = groups.get(g);
        if (cell) { cell.sum += v.sum; cell.n += v.n; }
        else groups.set(g, { sum: v.sum, n: v.n });
    });
    var keys = [];
    groups.forEach(function (v, k) { keys.push(k); });
    keys.sort(function (a, b) { return a - b; });

    var out = [];
    for (var i = 0; i < keys.length; i++) {
        var cell = groups.get(keys[i]);
        out.push({ ts: keys[i] * bucketMs, count: Math.round(cell.sum / cell.n) });
    }
    return out;
}

function getSeries(range) {
    if (!buckets) load();
    if (range === '7d') {
        var weekly = aggregate(RETAIN_MS, 60 * 60 * 1000);
        if (weekly.length >= 2) return weekly;
        /* Локальной истории ещё нет (первый визит) — показываем то,
           что отдал плагин, чтобы график не пустовал. */
        return normalizeServer(7 * 24 * 60 * 60 * 1000);
    }
    var day = 24 * 60 * 60 * 1000;
    var local = aggregate(day, BUCKET_MS);
    /* Снапшот плагина — готовое окно 24 ч, даже если он староват:
       лучше показать его, чем пустой график. */
    var fromServer = normalizeServer(day);
    if (local.length >= 2 && local.length >= fromServer.length) return local;
    return fromServer;
}

/* Приводит online_history плагина к {ts, count}, отбрасывая точки
   старше range. Если после фильтра ничего не осталось (снапшот давно
   не обновлялся), отдаём окно как есть — оно всё равно про 24 ч/7 дн. */
function normalizeServer(rangeMs) {
    if (!Array.isArray(serverHistory) || serverHistory.length === 0) return [];
    var edge = Date.now() - rangeMs;
    var fresh = [], all = [];
    for (var i = 0; i < serverHistory.length; i++) {
        var item = serverHistory[i];
        if (!item) continue;
        var ts = Number(item.ts != null ? item.ts : item.time);
        var count = Number(item.count != null ? item.count : item.players);
        if (!isFinite(ts) || !isFinite(count)) continue;
        var point = { ts: ts, count: count };
        all.push(point);
        if (ts >= edge) fresh.push(point);
    }
    return fresh.length >= 2 ? fresh : all;
}

function record(history, updatedAt, onlineNow) {
    if (!buckets) load();
    mergeServerHistory(history);
    var ts = Number(updatedAt);
    if (!isFinite(ts) || ts <= 0) ts = Date.now();
    if (onlineNow != null && isFinite(Number(onlineNow))) {
        addPoint(ts, Number(onlineNow));
    }
    prune();
    save(false);
    if (dirty) save(true);
}

/* Следим за currentData: app.js обновляет его каждые 5 минут. */
function poll() {
    var data = window.currentData;
    if (!data) return;
    var stamp = data.updated_at || 0;
    if (stamp && stamp === lastUpdatedAt) return;
    lastUpdatedAt = stamp;
    record(data.online_history || [], stamp, data.online_players);
    try {
        document.dispatchEvent(new CustomEvent('panel:online-history'));
    } catch (e) { /* CustomEvent не критичен */ }
}

function boot() {
    load();
    poll();
    setInterval(poll, POLL_MS);
    window.addEventListener('pagehide', function () { save(true); });
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') save(true);
    });
}

window.OnlineHistory = {
    record: record,
    getSeries: getSeries,
    clear: function () {
        buckets = new Map();
        serverHistory = [];
        dirty = true;
        save(true);
    }
};

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
} else {
    boot();
}
})();
