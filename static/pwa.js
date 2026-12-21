/* Live Translate - PWA bootstrap and install button.
 *
 * Registers the service worker that precaches the app shell and WebLLM runtime,
 * and wires the header "Install app" button to the browser's install prompt.
 * When the browser has no prompt (iOS Safari, or before installability checks
 * finish) the button shows manual install instructions instead.
 *
 * WebLLM model weights live in WebLLM's own Cache Storage entries (webllm-*),
 * which the service worker never deletes, so downloaded models stay cached
 * across app updates and offline launches.
 *
 * Kept external so it works under the app's Content-Security-Policy
 * (script-src 'self').
 */
(function () {
  var button = null;
  var deferredPrompt = null;
  var installed = false;
  var installedToastShown = false;

  function isStandalone() {
    try {
      if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
      if (window.matchMedia && window.matchMedia('(display-mode: window-controls-overlay)').matches) return true;
      return window.navigator.standalone === true;
    } catch (e) {
      return false;
    }
  }

  function notify(message, type, duration) {
    if (typeof window.showToast === 'function') {
      window.showToast(message, type || 'info', duration || 6000);
      return;
    }
    var root = document.getElementById('toastContainer');
    if (!root) return;
    var toast = document.createElement('div');
    toast.className = 'toast ' + (type || 'info');
    toast.textContent = message;
    root.appendChild(toast);
    setTimeout(function () { toast.remove(); }, duration || 6000);
  }

  function manualInstructions() {
    var ua = navigator.userAgent || '';
    var ios = /iPad|iPhone|iPod/.test(ua)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (ios) {
      return 'On iPhone or iPad: tap the Share button, then Add to Home Screen.';
    }
    if (/Edg\//.test(ua)) {
      return 'In Edge: open the ... menu, then Apps, then Install this site as an app.';
    }
    if (/Chrome|Chromium/.test(ua)) {
      return 'In Chrome: open the menu (three dots), then Install app, or use the install icon in the address bar.';
    }
    if (/Safari\//.test(ua) && !/Chrome|Chromium|Android/.test(ua)) {
      return 'In Safari on macOS: choose File, then Add to Dock.';
    }
    return 'Use your browser\u2019s Install app or Add to Home Screen option.';
  }

  function sync() {
    if (!button) return;
    var hidden = installed || isStandalone();
    button.hidden = hidden;
    button.title = deferredPrompt
      ? 'Install Live Translate as an app. Works offline; download a WebLLM model in Settings to translate offline.'
      : 'Install Live Translate as an app (shows your browser\u2019s install steps). Works offline; download a WebLLM model in Settings to translate offline.';
  }

  function announceInstalled() {
    if (installedToastShown) return;
    installedToastShown = true;
    notify('Live Translate installed. Download a WebLLM model in Settings \u2192 Translation to translate offline.', 'success', 8000);
  }

  function onInstallClick() {
    if (installed || isStandalone()) {
      sync();
      return;
    }
    if (!deferredPrompt || typeof deferredPrompt.prompt !== 'function') {
      notify(manualInstructions() + ' The app shell is cached for offline use.', 'info', 9000);
      return;
    }

    var promptEvent = deferredPrompt;
    deferredPrompt = null;
    button.disabled = true;

    Promise.resolve()
      .then(function () { return promptEvent.prompt(); })
      .then(function () { return promptEvent.userChoice; })
      .then(function (choice) {
        if (choice && choice.outcome === 'accepted') {
          installed = true;
          sync();
          announceInstalled();
        } else {
          notify('Install cancelled. You can install Live Translate anytime from this button.', 'info', 4500);
        }
      })
      .catch(function () {
        notify(manualInstructions(), 'info', 9000);
      })
      .finally(function () {
        if (button) {
          button.disabled = false;
          sync();
        }
      });
  }

  function initInstallButton() {
    button = document.getElementById('pwaInstallBtn');
    if (!button) return;
    installed = isStandalone();
    button.addEventListener('click', onInstallClick);
    sync();

    try {
      var media = window.matchMedia('(display-mode: standalone)');
      var onDisplayModeChange = function () {
        if (media.matches) installed = true;
        sync();
      };
      if (media.addEventListener) media.addEventListener('change', onDisplayModeChange);
      else if (media.addListener) media.addListener(onDisplayModeChange);
    } catch (e) { /* matchMedia is optional */ }
  }

  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    deferredPrompt = event;
    sync();
  });

  window.addEventListener('appinstalled', function () {
    installed = true;
    deferredPrompt = null;
    sync();
    announceInstalled();
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initInstallButton);
  } else {
    initInstallButton();
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker
        .register('sw.js')
        .then(function (reg) {
          console.log('Service worker registered', reg.scope);
        })
        .catch(function (err) {
          console.error('Service worker registration failed:', err);
        });
    });
  }
})();
