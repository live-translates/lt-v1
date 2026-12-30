/* Live Translate - Online version UI additions.
 *
 * Adds the edition banner, a locked Accounts chip, the "External Servers"
 * configuration card (LibreTranslate URL/key + offline fallback toggle), and a
 * capability overview that separates on-device, bring-your-own-server and
 * still-locked features.
 */
(function () {
    'use strict';

    const DONE_ATTR = 'data-pages-ui';
    const BANNER_KEY = 'lt_pages_banner_dismissed_v1';

    function icon(name, size) {
        return window.Icons ? Icons.svg(name, { size: size || 14 }) : '';
    }

    function toast(message, type, duration) {
        if (typeof window.showToast === 'function') {
            window.showToast(message, type || 'info', duration || 4000);
        }
    }

    function addEditionBanner() {
        if (document.querySelector('.pages-banner')) return;
        let dismissed = false;
        try { dismissed = localStorage.getItem(BANNER_KEY) === '1'; } catch (e) { dismissed = false; }
        if (dismissed) return;

        const header = document.querySelector('.app-header');
        if (!header) return;

        const banner = document.createElement('div');
        banner.className = 'pages-banner';
        banner.setAttribute('role', 'note');
        banner.innerHTML = `
            <span class="pages-banner-icon">${icon('lock', 15)}</span>
            <span class="pages-banner-text">
                <strong>Static edition.</strong>
                On-device translation (OPUS-MT / WASM on all devices, plus WebLLM / WebGPU), browser speech, TTS,
                sessions, recordings and glossaries work offline. Connect your own Ollama, LM Studio, LibreTranslate
                or cloud provider in Settings. Accounts, sharing and server-side Whisper stay locked (<em>Requires server</em>).
            </span>
            <button type="button" class="pages-banner-close" title="Dismiss notice" aria-label="Dismiss notice">${icon('close', 14)}</button>`;
        banner.querySelector('.pages-banner-close').addEventListener('click', () => {
            try { localStorage.setItem(BANNER_KEY, '1'); } catch (e) { /* private mode */ }
            banner.remove();
        });
        header.insertAdjacentElement('afterend', banner);
    }

    function addAccountLockChip() {
        const menu = document.getElementById('headerMenu');
        if (!menu || menu.querySelector('.pages-lock-chip')) return;
        const chip = document.createElement('span');
        chip.className = 'pages-lock-chip';
        chip.title = 'Accounts, sign-in, passkeys and per-user server storage require the Live Translate server.';
        chip.innerHTML = `${icon('lock', 13)}<span class="pages-lock-chip-text"><strong>Accounts</strong><span>Requires server</span></span>`;
        const authHeader = document.getElementById('authHeader');
        if (authHeader && authHeader.parentNode === menu) {
            menu.insertBefore(chip, authHeader);
        } else {
            menu.insertBefore(chip, menu.firstChild);
        }
    }

    function addExternalServersCard() {
        const grid = document.querySelector('#settingsModal .settings-grid');
        if (!grid || grid.querySelector('.pages-external-card')) return;

        const card = document.createElement('div');
        card.className = 'settings-card pages-external-card';
        card.innerHTML = `
            <details class="settings-card-details" open>
                <summary class="settings-card-header">
                    <div class="section-title-inline section-title-card">
                        <h3>LibreTranslate Server Settings</h3>
                    </div>
                    <span class="settings-card-chevron" aria-hidden="true"></span>
                </summary>
                <div class="settings-card-body">
                    <p class="settings-desc">
                        Connect your own LibreTranslate server directly from this browser (CORS must be enabled).
                        Credentials stay in this browser's local storage.
                    </p>
                    <div class="pages-form-grid">
                        <label class="pages-field pages-field-wide">
                            <span>LibreTranslate server URL</span>
                            <input type="url" id="pagesLibreUrl" placeholder="https://libretranslate.example.com or http://localhost:5000" spellcheck="false" autocomplete="off">
                        </label>
                        <label class="pages-field">
                            <span>LibreTranslate API key (optional)</span>
                            <input type="password" id="pagesLibreKey" placeholder="Optional API key" autocomplete="off">
                        </label>
                        <div class="pages-field pages-field-actions">
                            <div class="pages-inline-actions">
                                <button class="btn-primary small" id="pagesLibreSave" type="button">Save</button>
                                <button class="btn-secondary small" id="pagesLibreTest" type="button">Test connection</button>
                            </div>
                        </div>
                    </div>
                    <p class="settings-help-inline" id="pagesLibreStatus">Not configured.</p>
                    <label class="pages-toggle-row">
                        <input type="checkbox" id="pagesFallbackWebllm">
                        <span><strong>Offline fallback to WebLLM</strong> &mdash; if a remote server is unreachable or you are
                        offline, translate with a downloaded WebLLM model instead of failing.</span>
                    </label>
                </div>
            </details>`;

        const transCard = grid.querySelector('#settingsCardTranslation');
        if (transCard) {
            transCard.insertAdjacentElement('afterend', card);
        } else {
            grid.appendChild(card);
        }
    }

    function addServerCapabilitiesCard() {
        const grid = document.querySelector('#settingsModal .settings-grid');
        if (!grid || grid.querySelector('.pages-server-card')) return;

        const badge = (text) => `<span class="pages-lock-badge">${icon('lock', 12)} ${text}</span>`;
        const okBadge = (text) => `<span class="pages-ok-badge">${icon('check', 12)} ${text}</span>`;
        const byoBadge = (text) => `<span class="pages-byo-badge">${icon('link', 12)} ${text}</span>`;

        const rows = [
            ['Offline NMT (OPUS-MT · WASM)', okBadge('On-device'), 'Works on all devices, including phones and browsers without WebGPU; automatically backs up LibreTranslate when no server is configured or reachable.'],
            ['WebLLM translation', okBadge('On-device'), 'Runs on your GPU via WebGPU; downloaded models are cached in this browser.'],
            ['Edge Translator fallback', okBadge('On-device'), 'Used when WebLLM/WebGPU is unavailable and Edge\'s local translator model is installed.'],
            ['Browser speech-to-text', okBadge('On-device'), 'Web Speech API / on-device speech packs where supported.'],
            ['Browser text-to-speech', okBadge('On-device'), 'Local voices with auto-speak.'],
            ['Sessions, recordings, glossaries & exports', okBadge('On-device'), 'Stored locally in this browser.'],
            ['LibreTranslate', byoBadge('Your server'), 'Set the server URL (and optional API key) in LibreTranslate Server Settings.'],
            ['Ollama', byoBadge('Your server'), 'Set the Ollama server URL in AI / LLM Providers & API Keys.'],
            ['LM Studio / OpenAI-compatible', byoBadge('Your server'), 'Set any local or remote OpenAI-compatible base URL (including llama.cpp).'],
            ['Cloud AI providers', byoBadge('Your key'), 'OpenAI, Anthropic, Google Gemini, DeepSeek, Cohere, Groq, Grok, Mistral, Perplexity and Meta AI, called directly from this browser.'],
            ['Cloud STT', byoBadge('Your key'), 'OpenAI and Groq speech-to-text with your own key.'],
            ['Accounts', badge('Requires server'), 'Sign-in, registration, passkeys and guest login.'],
            ['Session sharing', badge('Requires server'), 'Live View links, join codes and QR codes.'],
            ['Whisper (server-side)', badge('Requires server'), 'Server-side Whisper speech-to-text.'],
            ['llama.cpp / GGUF management', badge('Requires server'), 'Downloads and server control (point LM Studio at a local llama.cpp server instead).'],
            ['Speaker diarization', badge('Requires server'), 'Speaker attribution for recordings.'],
        ];

        const rowsHtml = rows.map(([feature, status, details]) => `
                            <tr>
                                <td class="cap-feature"><strong>${feature}</strong></td>
                                <td class="cap-status">${status}</td>
                                <td class="cap-details">${details}</td>
                            </tr>`).join('');

        const card = document.createElement('div');
        card.className = 'settings-card settings-card-full pages-server-card';
        card.innerHTML = `
            <details class="settings-card-details" open>
                <summary class="settings-card-header">
                    <div class="section-title-inline section-title-card">
                        <h3>Online Version &mdash; Capabilities</h3>
                    </div>
                    <span class="settings-card-chevron" aria-hidden="true"></span>
                </summary>
                <div class="settings-card-body">
                    <p class="settings-desc">
                        This build has no Live Translate backend. On-device features work offline; remote features work
                        when you connect your own server or enter your own key; the rest stays locked until the full
                        Live Translate server is used.
                    </p>
                    <div class="pages-capabilities-wrap">
                        <table class="pages-capabilities-table">
                            <thead>
                                <tr>
                                    <th scope="col">Feature</th>
                                    <th scope="col">Availability</th>
                                    <th scope="col">Details</th>
                                </tr>
                            </thead>
                            <tbody>${rowsHtml}
                            </tbody>
                        </table>
                    </div>
                    <p class="settings-help-inline pages-capabilities-note">
                        <strong>Offline PWA:</strong> the app shell, docs and WebLLM runtime are precached. Download an
                        OPUS-MT pair or WebLLM model once while online (Settings &rarr; Translation) and translation
                        keeps working offline when remote servers are unavailable.
                    </p>
                </div>
            </details>`;

        const resetRow = grid.querySelector('.settings-reset-row');
        if (resetRow) {
            grid.insertBefore(card, resetRow);
        } else {
            grid.appendChild(card);
        }
    }

    function decorateFooter() {
        const center = document.querySelector('.app-footer .footer-center');
        if (center) center.textContent = 'Live Translate \u00B7 Online version';
    }

    function setLibreStatus(text, kind) {
        const el = document.getElementById('pagesLibreStatus');
        if (!el) return;
        el.textContent = text;
        el.className = 'settings-help-inline' + (kind ? ' pages-status-' + kind : '');
    }

    function bindExternalServersControls() {
        const urlInput = document.getElementById('pagesLibreUrl');
        const keyInput = document.getElementById('pagesLibreKey');
        const saveBtn = document.getElementById('pagesLibreSave');
        const testBtn = document.getElementById('pagesLibreTest');
        const fallbackCheckbox = document.getElementById('pagesFallbackWebllm');
        if (!urlInput || !keyInput || !saveBtn || !testBtn) return;

        const settings = window.userSettings || {};
        urlInput.value = settings.libretranslate_url || '';
        keyInput.value = settings.libretranslate_api_key || '';
        if (fallbackCheckbox) fallbackCheckbox.checked = settings.server_fallback_webllm !== false;

        const describeUrl = () => {
            const url = (urlInput.value || '').trim().replace(/\/+$/, '');
            if (!url) {
                setLibreStatus('Not configured. Add a LibreTranslate server URL to use the LibreTranslate engine.', 'muted');
                return;
            }
            setLibreStatus('Configured: ' + url + '. Use Test connection to verify it is reachable and allows CORS.', 'muted');
        };
        describeUrl();

        urlInput.addEventListener('input', () => {
            setLibreStatus('Unsaved changes \u2014 click Save.', 'warning');
        });
        keyInput.addEventListener('input', () => {
            setLibreStatus('Unsaved changes \u2014 click Save.', 'warning');
        });

        saveBtn.addEventListener('click', async () => {
            const url = (urlInput.value || '').trim().replace(/\/+$/, '');
            const key = (keyInput.value || '').trim();
            saveBtn.disabled = true;
            try {
                if (typeof window.updateSetting === 'function') {
                    await window.updateSetting('libretranslate_url', url);
                    await window.updateSetting('libretranslate_api_key', key);
                }
                setLibreStatus(url ? 'Saved: ' + url : 'Saved: LibreTranslate disabled (no URL).', 'ok');
                toast('LibreTranslate server settings saved', 'success');
                if (typeof window.refreshServiceStatus === 'function') void window.refreshServiceStatus();
            } catch (e) {
                setLibreStatus('Could not save: ' + (e && e.message ? e.message : 'unknown error'), 'error');
            } finally {
                saveBtn.disabled = false;
            }
        });

        testBtn.addEventListener('click', async () => {
            const url = (urlInput.value || '').trim().replace(/\/+$/, '');
            const key = (keyInput.value || '').trim();
            if (!url) {
                setLibreStatus('Enter a LibreTranslate server URL first.', 'warning');
                return;
            }
            if (!window.LT_PAGES_REMOTE || typeof window.LT_PAGES_REMOTE.probeLibre !== 'function') {
                setLibreStatus('Remote helper is not loaded.', 'error');
                return;
            }
            const previous = testBtn.textContent;
            testBtn.disabled = true;
            testBtn.textContent = 'Testing\u2026';
            setLibreStatus('Testing ' + url + '\u2026', 'muted');
            try {
                const result = await window.LT_PAGES_REMOTE.probeLibre({ url, apiKey: key });
                if (result.ok) {
                    setLibreStatus('Connected to ' + url + '.', 'ok');
                    toast('LibreTranslate connected', 'success');
                } else {
                    setLibreStatus('Not reachable: ' + (result.error || 'connection failed'), 'error');
                    toast('LibreTranslate is not reachable', 'warning', 5000);
                }
            } catch (e) {
                setLibreStatus('Not reachable: ' + (e && e.message ? e.message : 'connection failed'), 'error');
            } finally {
                testBtn.disabled = false;
                testBtn.textContent = previous;
            }
        });

        if (fallbackCheckbox) {
            fallbackCheckbox.addEventListener('change', async () => {
                if (typeof window.updateSetting === 'function') {
                    await window.updateSetting('server_fallback_webllm', fallbackCheckbox.checked);
                }
                toast(
                    fallbackCheckbox.checked
                        ? 'Offline fallback to WebLLM enabled'
                        : 'Offline fallback to WebLLM disabled',
                    'success'
                );
            });
        }
    }

    function bindConnectivityEvents() {
        window.addEventListener('online', () => {
            toast('Back online', 'success', 3000);
            if (typeof window.refreshServiceStatus === 'function') void window.refreshServiceStatus();
        });
        window.addEventListener('offline', () => {
            toast(
                'Offline \u2014 downloaded OPUS-MT/WebLLM models, browser speech and local servers still work.',
                'warning',
                6000
            );
            if (typeof window.refreshServiceStatus === 'function') void window.refreshServiceStatus();
        });
    }

    function onAppReady(fn) {
        if (window.LT_PAGES_READY) {
            fn();
        } else {
            window.addEventListener('lt-pages-ready', fn, { once: true });
        }
    }

    function init() {
        if (document.documentElement.getAttribute(DONE_ATTR) === '1') return;
        document.documentElement.setAttribute(DONE_ATTR, '1');
        addEditionBanner();
        addAccountLockChip();
        addExternalServersCard();
        addServerCapabilitiesCard();
        decorateFooter();
        bindConnectivityEvents();
        onAppReady(() => {
            bindExternalServersControls();
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
