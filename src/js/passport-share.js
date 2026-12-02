/* ============================================================
   SOVEREIGNTY PANEL · PASSPORT-SHARE.JS v1.0
   ============================================================
   Шеринг паспорта страны:

     • «Поделиться»  — navigator.share (Android/iOS), иначе копирование
                       ссылки ?country=<имя> с тостом;
     • «Картинка»    — рисует карточку 1200×630 на canvas и отдаёт её
                       через тот же нативный шит (файлом) либо скачивает
                       PNG. Так ссылка в Discord/Telegram получает
                       превью с гербом и цифрами страны.

   Никаких зависимостей: canvas-2D + PanelIcons для герба не нужен,
   щит рисуется векторно по тем же контурам, что в country-passport.js.

   Подключать после country-passport.js и panel-export.js.
   ============================================================ */
(function () {
'use strict';

var CARD_W = 1200;
var CARD_H = 630;

var T = {
    share:      '\u041f\u043e\u0434\u0435\u043b\u0438\u0442\u044c\u0441\u044f',
    image:      '\u041a\u0430\u0440\u0442\u0438\u043d\u043a\u0430',
    copied:     '\u0421\u0441\u044b\u043b\u043a\u0430 \u0441\u043a\u043e\u043f\u0438\u0440\u043e\u0432\u0430\u043d\u0430',
    copyFail:   '\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u0441\u043a\u043e\u043f\u0438\u0440\u043e\u0432\u0430\u0442\u044c',
    imgOk:      '\u041a\u0430\u0440\u0442\u0438\u043d\u043a\u0430 \u0441\u043e\u0445\u0440\u0430\u043d\u0435\u043d\u0430',
    imgErr:     '\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u0441\u043e\u0431\u0440\u0430\u0442\u044c \u043a\u0430\u0440\u0442\u0438\u043d\u043a\u0443',
    shareTitle: 'Sovereignty \u2014 ',
    labelLeader:'\u041b\u0438\u0434\u0435\u0440',
    labelChunks:'\u0427\u0430\u043d\u043a\u0438',
    labelBank:  '\u041a\u0430\u0437\u043d\u0430',
    labelWars:  '\u0412\u043e\u0439\u043d\u044b',
    labelPacts: '\u041f\u0430\u043a\u0442\u044b',
    labelOnline:'\u041e\u043d\u043b\u0430\u0439\u043d',
    labelIP:    'sovereignty.millida.host'
};

/* Палитра карточки — антикварная, не зависит от темы: PNG уходит
   в мессенджер, где тема получателя неизвестна. */
var PAL = {
    bg: '#F4EBD3',
    bgDark: '#E7DBBB',
    ink: '#2A1A0F',
    inkSoft: '#4A3520',
    inkPale: '#6B5138',
    brass: '#A88A48',
    brassDark: '#6E5828',
    wax: '#8B2020',
    olive: '#52682A'
};

function toast(msg) {
    if (typeof window.showToast === 'function') window.showToast(msg);
}

function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
}

function money(a) {
    var v = Number(a) || 0;
    if (Math.abs(v) >= 1000000) return (v / 1000000).toFixed(1).replace('.0', '') + 'M';
    if (Math.abs(v) >= 1000) return (v / 1000).toFixed(1).replace('.0', '') + 'k';
    return String(Math.round(v));
}

function shareUrl(name) {
    return location.origin + location.pathname + '?country=' + encodeURIComponent(name);
}

/* ============================================================
   1. Карточка 1200×630
   ============================================================ */
function shieldPath(ctx) {
    ctx.beginPath();
    ctx.moveTo(10, 5);
    ctx.lineTo(90, 5);
    ctx.lineTo(90, 60);
    ctx.quadraticCurveTo(90, 105, 50, 115);
    ctx.quadraticCurveTo(10, 105, 10, 60);
    ctx.closePath();
}

function drawShield(ctx, x, y, size, color) {
    var s = size / 120;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);

    ctx.save();
    ctx.translate(3, 3);
    shieldPath(ctx);
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fill();
    ctx.restore();

    shieldPath(ctx);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = PAL.ink;
    ctx.stroke();

    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.beginPath();
    ctx.moveTo(15, 10);
    ctx.lineTo(85, 10);
    ctx.lineTo(85, 58);
    ctx.quadraticCurveTo(85, 98, 50, 108);
    ctx.quadraticCurveTo(15, 98, 15, 58);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
}

function drawStat(ctx, x, y, label, value) {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = "600 15px 'EB Garamond', Georgia, serif";
    ctx.fillStyle = PAL.inkPale;
    ctx.fillText(label.toUpperCase(), x, y);
    ctx.font = "700 30px 'EB Garamond', Georgia, serif";
    ctx.fillStyle = PAL.ink;
    ctx.fillText(value, x, y + 34);
}

function drawCard(country, data, onlineNow) {
    var canvas = document.createElement('canvas');
    canvas.width = CARD_W;
    canvas.height = CARD_H;
    var ctx = canvas.getContext('2d');

    var grad = ctx.createLinearGradient(0, 0, CARD_W, CARD_H);
    grad.addColorStop(0, PAL.bg);
    grad.addColorStop(1, PAL.bgDark);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, CARD_W, CARD_H);

    ctx.strokeStyle = PAL.brass;
    ctx.lineWidth = 4;
    ctx.strokeRect(18, 18, CARD_W - 36, CARD_H - 36);
    ctx.lineWidth = 1;
    ctx.strokeRect(30, 30, CARD_W - 60, CARD_H - 60);

    var accent = country.color || PAL.brass;
    drawShield(ctx, 72, 76, 150, accent);

    ctx.textAlign = 'left';
    ctx.font = "700 22px 'EB Garamond', Georgia, serif";
    ctx.fillStyle = PAL.brassDark;
    ctx.fillText('SOVEREIGNTY', 250, 108);

    ctx.font = "700 64px 'EB Garamond', Georgia, serif";
    ctx.fillStyle = PAL.ink;
    var name = String(country.name || '—');
    if (ctx.measureText(name).width > CARD_W - 320) {
        ctx.font = "700 46px 'EB Garamond', Georgia, serif";
    }
    ctx.fillText(name, 250, 176);

    ctx.font = "400 24px 'EB Garamond', Georgia, serif";
    ctx.fillStyle = PAL.inkSoft;
    ctx.fillText(T.labelLeader + ': ' + (country.owner || '?'), 250, 214);

    ctx.strokeStyle = 'rgba(168, 138, 72, 0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(72, 258);
    ctx.lineTo(CARD_W - 72, 258);
    ctx.stroke();

    var wars = country.active_wars || 0;
    var stats = [
        [T.labelChunks, (country.claims || 0) + ' / ' + (country.max_claims || '?')],
        [T.labelBank, money(country.bank || 0)],
        [T.labelPacts, String(country.pacts || 0)],
        [T.labelWars, String(wars)]
    ];
    for (var i = 0; i < stats.length; i++) {
        drawStat(ctx, 72 + i * 268, 316, stats[i][0], stats[i][1]);
    }

    var delta = country.claims_delta_7d || 0;
    ctx.font = "600 20px 'EB Garamond', Georgia, serif";
    ctx.fillStyle = delta > 0 ? PAL.olive : (delta < 0 ? PAL.wax : PAL.inkPale);
    ctx.fillText('\u0420\u043e\u0441\u0442 7\u0434: ' + (delta > 0 ? '+' : '') + delta, 72, 396);

    ctx.font = "400 20px 'EB Garamond', Georgia, serif";
    ctx.fillStyle = PAL.inkSoft;
    ctx.fillText(T.labelOnline + ': ' + onlineNow + ' / ' + ((data && data.max_players) || '?'), 300, 396);

    ctx.strokeStyle = 'rgba(168, 138, 72, 0.55)';
    ctx.beginPath();
    ctx.moveTo(72, 440);
    ctx.lineTo(CARD_W - 72, 440);
    ctx.stroke();

    ctx.font = "700 26px 'EB Garamond', Georgia, serif";
    ctx.fillStyle = PAL.wax;
    ctx.fillText(T.labelIP, 72, 496);

    ctx.font = "400 18px 'EB Garamond', Georgia, serif";
    ctx.fillStyle = PAL.inkPale;
    var stamp = new Date().toLocaleDateString('ru-RU', { day: '2-digit', month: 'long', year: 'numeric' });
    ctx.fillText(stamp, 72, 534);

    ctx.textAlign = 'right';
    ctx.fillText(shareUrl(country.name).replace(/^https?:\/\//, ''), CARD_W - 72, 534);

    return canvas;
}

function canvasToBlob(canvas) {
    return new Promise(function (resolve, reject) {
        if (typeof canvas.toBlob !== 'function') {
            try {
                var dataUrl = canvas.toDataURL('image/png');
                var bin = atob(dataUrl.split(',')[1]);
                var arr = new Uint8Array(bin.length);
                for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
                resolve(new Blob([arr], { type: 'image/png' }));
            } catch (e) { reject(e); }
            return;
        }
        canvas.toBlob(function (blob) {
            if (blob) resolve(blob); else reject(new Error('toBlob: null'));
        }, 'image/png');
    });
}

function download(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.position = 'fixed';
    a.style.left = '-9999px';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
        if (a.parentNode) a.parentNode.removeChild(a);
        URL.revokeObjectURL(url);
    }, 300);
}

function safeFileName(name) {
    return String(name).replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60) || 'country';
}

/* ============================================================
   2. Действия
   ============================================================ */
function findCountry(name) {
    var data = window.currentData;
    if (!data || !data.countries) return null;
    for (var i = 0; i < data.countries.length; i++) {
        if (data.countries[i].name === name) return data.countries[i];
    }
    return null;
}

function copyFallback(text) {
    return new Promise(function (resolve) {
        if (navigator.clipboard && window.isSecureContext) {
            navigator.clipboard.writeText(text).then(function () { resolve(true); },
                function () { resolve(false); });
            return;
        }
        try {
            var ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            var ok = document.execCommand('copy');
            document.body.removeChild(ta);
            resolve(ok);
        } catch (e) { resolve(false); }
    });
}

function shareCountry(name) {
    var url = shareUrl(name);
    var country = findCountry(name);
    var title = T.shareTitle + name;
    var text = country
        ? name + ' \u2014 ' + (country.claims || 0) + ' \u0447\u0430\u043d\u043a\u043e\u0432, ' +
          '\u043a\u0430\u0437\u043d\u0430 ' + money(country.bank || 0)
        : title;

    if (navigator.share) {
        navigator.share({ title: title, text: text, url: url }).catch(function () {
            /* Пользователь отменил шит — это не ошибка, ничего не делаем. */
        });
        return;
    }
    copyFallback(url).then(function (ok) {
        toast(ok ? T.copied : T.copyFail);
    });
}

function shareImage(name) {
    var country = findCountry(name);
    if (!country) { toast(T.imgErr); return; }
    var data = window.currentData;
    var onlineNow = (data && data.online_players) || 0;

    var blob;
    try {
        var canvas = drawCard(country, data, onlineNow);
        blob = canvasToBlob(canvas);
    } catch (e) {
        console.error('[PassportShare/draw]', e);
        toast(T.imgErr);
        return;
    }

    blob.then(function (file) {
        var filename = 'sovereignty-' + safeFileName(name) + '.png';
        var shareFile = null;
        try {
            shareFile = new File([file], filename, { type: 'image/png' });
        } catch (e) { shareFile = null; }

        if (shareFile && navigator.canShare && navigator.canShare({ files: [shareFile] })) {
            navigator.share({
                files: [shareFile],
                title: T.shareTitle + name,
                text: shareUrl(name)
            }).catch(function () {
                download(file, filename);
            });
            return;
        }
        download(file, filename);
        toast(T.imgOk);
    }, function (err) {
        console.error('[PassportShare/blob]', err);
        toast(T.imgErr);
    });
}

/* ============================================================
   3. Кнопки в паспорте
   ============================================================ */
function actionButton(act, label, iconName) {
    var b = el('button', 'map-btn pp-action-btn');
    b.setAttribute('type', 'button');
    b.setAttribute('data-pp-act', act);
    if (iconName && window.PanelIcons && window.PanelIcons.element) {
        b.appendChild(window.PanelIcons.element(iconName, 16));
        b.appendChild(document.createTextNode(' '));
    }
    b.appendChild(document.createTextNode(label));
    return b;
}

function injectButtons() {
    var body = document.getElementById('pp-body');
    if (!body) return;
    var actions = body.querySelector('.pp-actions');
    if (!actions) return;
    if (actions.querySelector('[data-pp-act="share"]')) return;

    actions.appendChild(actionButton('share', T.share, 'users'));
    actions.appendChild(actionButton('img', T.image, 'image'));
}

function onPassportClick(e) {
    var btn = e.target.closest('[data-pp-act]');
    if (!btn) return;
    var act = btn.getAttribute('data-pp-act');
    if (act !== 'share' && act !== 'img') return;
    var m = document.getElementById('country-modal');
    if (!m) return;
    var name = m.getAttribute('data-country');
    if (!name) return;
    if (act === 'share') shareCountry(name);
    else shareImage(name);
}

function install() {
    if (window.__passportShareInstalled) return;
    window.__passportShareInstalled = true;

    document.addEventListener('click', onPassportClick, true);

    /* Кнопки живут внутри модалки, которую passport пересобирает
       через clearNode() при каждом открытии — поэтому наблюдаем
       точечно за модалкой, а не за всем body. */
    var tries = 0;
    (function watchModal() {
        var modal = document.getElementById('country-modal');
        if (modal) {
            new MutationObserver(injectButtons).observe(modal, { childList: true, subtree: true });
            injectButtons();
            return;
        }
        if (++tries < 50) setTimeout(watchModal, 100);
    })();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', install);
} else {
    install();
}

window.PassportShare = {
    share: shareCountry,
    image: shareImage,
    url: shareUrl,
    /* Диагностика/превью: отдать canvas без скачивания и шаринга. */
    canvas: function (name) {
        var country = findCountry(name);
        if (!country) return null;
        var data = window.currentData;
        return drawCard(country, data, (data && data.online_players) || 0);
    }
};
})();