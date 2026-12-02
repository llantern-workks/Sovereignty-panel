/* ============================================================
   SOVEREIGNTY PANEL · PWA.JS v1.0
   ============================================================
   Доводит PWA-каркас до рабочего состояния:

     • ловит beforeinstallprompt и показывает свою кнопку «Установить»
       в шапке (родной мини-инфобар Chromium на мобильных выглядит
       чужеродно на пергаментной вёрстке);
     • скрывает кнопку, если приложение уже запущено из иконки
       (display-mode: standalone) или пользователь отказался;
     • «отказ» помним 30 дней в localStorage, чтобы не приставать;
     • на iOS, где beforeinstallprompt нет, показывает подсказку
       «Поделиться → На экран Домой» один раз.

   Подключать после panel-perf.js (он регистрирует SW).
   ============================================================ */
(function () {
'use strict';

var KEY_DISMISS = 'panel_pwa_dismissed_at';
var DISMISS_MS = 30 * 24 * 60 * 60 * 1000;
var T = {
    install: '\u0423\u0441\u0442\u0430\u043d\u043e\u0432\u0438\u0442\u044c',
    title:   '\u0423\u0441\u0442\u0430\u043d\u043e\u0432\u0438\u0442\u044c \u043f\u0430\u043d\u0435\u043b\u044c',
    ios:     '\u041f\u043e\u0434\u0435\u043b\u0438\u0442\u044c\u0441\u044f \u2192 \u041d\u0430 \u044d\u043a\u0440\u0430\u043d \u00ab\u0414\u043e\u043c\u043e\u0439\u00bb',
    later:   '\u041f\u043e\u0437\u0436\u0435'
};

var deferredPrompt = null;
var button = null;

function isStandalone() {
    if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
    if (window.matchMedia && window.matchMedia('(display-mode: minimal-ui)').matches) return true;
    if (navigator.standalone) return true;
    return false;
}

function isDismissed() {
    try {
        var at = Number(localStorage.getItem(KEY_DISMISS) || 0);
        if (!at) return false;
        return Date.now() - at < DISMISS_MS;
    } catch (e) {
        return false;
    }
}

function dismiss() {
    try { localStorage.setItem(KEY_DISMISS, String(Date.now())); } catch (e) {}
    hideButton();
}

function removeButton() {
    if (button && button.parentNode) button.parentNode.removeChild(button);
    button = null;
}

function hideButton() {
    removeButton();
}

function ensureButton() {
    if (button && document.body.contains(button)) return button;
    var meta = document.querySelector('.header-meta');
    if (!meta) return null;

    button = document.createElement('button');
    button.className = 'badge btn-badge pwa-install-btn';
    button.type = 'button';
    button.title = T.title;
    button.setAttribute('aria-label', T.title);
    button.textContent = T.install;
    button.addEventListener('click', onInstallClick);
    meta.insertBefore(button, meta.firstChild);
    return button;
}

function onInstallClick() {
    if (!deferredPrompt) {
        /* iOS/старый Safari: нативного промпта нет — объясняем жестом. */
        if (typeof window.showToast === 'function') window.showToast(T.ios);
        dismiss();
        return;
    }
    var prompt = deferredPrompt;
    deferredPrompt = null;
    hideButton();
    prompt.prompt();
    prompt.userChoice.then(function (choice) {
        if (choice && choice.outcome === 'dismissed') dismiss();
    }, function () { dismiss(); });
}

function installPromptCapture() {
    window.addEventListener('beforeinstallprompt', function (e) {
        e.preventDefault();
        deferredPrompt = e;
        if (isStandalone() || isDismissed()) return;
        ensureButton();
    });

    window.addEventListener('appinstalled', function () {
        deferredPrompt = null;
        hideButton();
        try { localStorage.removeItem(KEY_DISMISS); } catch (e) {}
        if (typeof window.showToast === 'function') window.showToast('\u041f\u0430\u043d\u0435\u043b\u044c \u0443\u0441\u0442\u0430\u043d\u043e\u0432\u043b\u0435\u043d\u0430');
    });
}

/* Вышли из режима приложения (например, открыли во вкладке) — снова
   показываем кнопку, если пользователь ещё не отказывался. */
function watchDisplayMode() {
    if (!window.matchMedia) return;
    var mq = window.matchMedia('(display-mode: standalone)');
    var onChange = function () {
        if (!mq.matches && deferredPrompt && !isDismissed()) ensureButton();
        else hideButton();
    };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
    onChange();
}

function boot() {
    if (isStandalone()) {
        document.documentElement.classList.add('is-standalone');
    }
    installPromptCapture();
    watchDisplayMode();
    console.log('[PWA] v1.0 ready (install prompt + display-mode)');
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
} else {
    boot();
}

window.PWA = {
    isStandalone: isStandalone,
    canInstall: function () { return !!deferredPrompt; },
    promptInstall: onInstallClick,
    reset: function () {
        try { localStorage.removeItem(KEY_DISMISS); } catch (e) {}
    }
};
})();
