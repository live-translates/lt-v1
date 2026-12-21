/* Live Translate - GitHub Pages edition remote/direct provider adapters.
 *
 * Calls user-supplied servers straight from the browser:
 *   - LibreTranslate (POST /translate, GET /languages)
 *   - Ollama (GET /api/tags, POST /api/chat)
 *   - LM Studio / OpenAI-compatible local servers
 *   - Cloud LLM providers with the user's own API key
 *   - Cloud STT (OpenAI / Groq /audio/transcriptions)
 *
 * Nothing here talks to the Flask server. Requests go directly to the URL the
 * user configured, so those servers must allow CORS from this origin. API keys
 * are read from this browser's settings and are never sent anywhere else.
 */
(function () {
    'use strict';

    const CFG = window.LT_PAGES_CONFIG || {};
    const nativeFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;

    const DEFAULT_TIMEOUT_MS = 45000;
    const PROBE_TIMEOUT_MS = 5000;
    const TRANSLATE_LIBRE_TIMEOUT_MS = 30000;
    const STT_TIMEOUT_MS = 90000;

    const FALLBACK_MODELS = {
        openai: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1', 'o4-mini'],
        anthropic: ['claude-sonnet-4-5-20250929', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
        gemini: ['gemini-1.5-flash', 'gemini-2.0-flash', 'gemini-2.5-flash'],
        deepseek: ['deepseek-chat', 'deepseek-reasoner'],
        cohere: ['command-r-plus', 'command-r', 'command-a-03-2025'],
        groq: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'llama-3.1-70b-versatile'],
        grok: ['grok-beta', 'grok-3-mini', 'grok-4'],
        mistral: ['mistral-small-latest', 'mistral-large-latest', 'open-mistral-nemo'],
        perplexity: ['sonar', 'sonar-pro', 'sonar-reasoning', 'sonar-reasoning-pro', 'sonar-deep-research'],
        meta: ['muse-spark-1.1'],
    };

    const NON_CHAT_MODEL_MARKERS = [
        'embed', 'embedding', 'whisper', 'tts', 'dall-e', 'moderation', 'rerank',
        'audio', 'image', 'aqa', 'imagen', 'veo', 'learnlm', 'transcribe', 'speech',
    ];

    function providerConfig(provider) {
        return (((CFG.llm || {}).providers || {})[provider]) || {};
    }

    function providerName(provider) {
        return providerConfig(provider).name || provider;
    }

    function trimSlash(url) {
        return String(url || '').trim().replace(/\/+$/, '');
    }

    function settingsOf(settings) {
        if (settings && typeof settings === 'object') return settings;
        return window.userSettings || {};
    }

    function resolveBaseUrl(provider, settings) {
        const s = settingsOf(settings);
        const cfg = providerConfig(provider);
        const overrides = (s.provider_base_urls && typeof s.provider_base_urls === 'object')
            ? s.provider_base_urls
            : {};

        if (provider === 'ollama') {
            let url = trimSlash(s.ollama_url || 'http://localhost:11434');
            url = url.replace(/\/api$/i, '');
            return url;
        }
        if (provider === 'lmstudio') {
            let url = trimSlash(s.lmstudio_url || 'http://localhost:1234/v1');
            if (!/\/v1$/i.test(url)) url += '/v1';
            return url;
        }
        return trimSlash(overrides[provider] || cfg.base_url || '');
    }

    function fallbackModelsFor(provider) {
        const cfg = providerConfig(provider);
        const list = [];
        if (cfg.default_model) list.push(cfg.default_model);
        (FALLBACK_MODELS[provider] || []).forEach((model) => {
            if (model && list.indexOf(model) === -1) list.push(model);
        });
        return list;
    }

    function filterChatModels(models) {
        const filtered = (models || []).filter((id) => {
            const lower = String(id || '').toLowerCase();
            if (!lower) return false;
            return !NON_CHAT_MODEL_MARKERS.some((marker) => lower.indexOf(marker) !== -1);
        });
        return filtered.length ? filtered : (models || []);
    }

    function uniqueModels(models) {
        const seen = new Set();
        const out = [];
        (models || []).forEach((id) => {
            const value = String(id || '').trim();
            if (!value || seen.has(value)) return;
            seen.add(value);
            out.push(value);
        });
        return out.slice(0, 200);
    }

    function cleanOutput(text) {
        let out = String(text || '').trim();
        out = out.replace(/<think>[\s\S]*?<\/think>/gi, '');
        out = out.replace(/<thinking>[\s\S]*?<\/thinking>/gi, '');
        out = out.replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, '');
        out = out.replace(/<\|?im_(?:start|end)\|?>/g, '');
        out = out.replace(/^\s*(?:translation|translated text)\s*[:：]\s*/i, '');
        out = out.replace(/^```[a-z]*\n?([\s\S]*?)```$/i, '$1');
        return out.trim();
    }

    function apiKeyMissing(provider, apiKey) {
        const cfg = providerConfig(provider);
        if (!cfg.requires_key) return '';
        if (apiKey) return '';
        return 'An API key is required for ' + providerName(provider) +
            '. Add it in Settings \u2192 AI / LLM Providers & API Keys.';
    }

    async function readError(response) {
        let message = 'HTTP ' + response.status;
        try {
            const data = await response.json();
            if (data) {
                if (typeof data.error === 'string') message = data.error;
                else if (data.error && typeof data.error.message === 'string') message = data.error.message;
                else if (typeof data.message === 'string') message = data.message;
                else if (Array.isArray(data) && data[0] && data[0].error && data[0].error.message) {
                    message = data[0].error.message;
                }
            }
        } catch (e) { /* response body was not JSON */ }
        if (response.status === 401 && !/key|auth/i.test(message)) {
            message = 'Authentication failed. Check your API key.';
        }
        if (response.status === 403 && !/key|auth|permission|forbidden/i.test(message)) {
            message = 'Access denied. Check your API key and model access.';
        }
        if (response.status === 429) {
            message = 'Rate limit exceeded. Wait and try again.';
        }
        return message;
    }

    function networkMessage(name, error) {
        const raw = (error && error.name === 'AbortError')
            ? 'request timed out'
            : ((error && error.message) || String(error));
        return 'Could not reach ' + name + ' (' + raw + '). Check the URL, that the server is running, ' +
            'and that it allows CORS from ' + window.location.origin + '.';
    }

    async function fetchWithTimeout(url, options, timeoutMs) {
        if (!nativeFetch) throw new Error('fetch is not available');
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs || DEFAULT_TIMEOUT_MS);
        try {
            return await nativeFetch(url, Object.assign({}, options, { signal: controller.signal }));
        } finally {
            clearTimeout(timer);
        }
    }

    /* -------------------------------------------------- prompt builders */
    function buildTranslationPrompt(opts) {
        const target = opts.targetLabel || opts.targetLanguage || 'the target language';
        const rawSource = String(opts.sourceLabel || opts.sourceLanguage || '').trim();
        const source = /^auto(\s+detect)?$/i.test(rawSource) ? '' : rawSource;
        const lines = [
            'You are a professional translator. Translate the user text into ' + target + '.',
            source ? 'The text is written in ' + source + '.' : '',
            'Rules:',
            opts.includePhonetics
                ? '- Output the translation first. If the translation or source text contains non-Latin characters, append on separate lines "Pronunciation: <Latin-letter reading>" for the translation and "Source pronunciation: <Latin-letter reading>" for the source. Use Hepburn romaji for Japanese including Kanji, and Hanyu Pinyin with tone marks for Chinese. Add no other notes.'
                : '- Output only the translation. No notes, labels, quotes or explanation.',
            '- Keep numbers, names, formatting and line breaks as they are.',
            '- Match the tone of the original.',
            opts.aiAutoCorrect === false ? '' : '- Silently fix obvious spelling and typing mistakes.',
        ];
        if (Array.isArray(opts.glossaryTerms) && opts.glossaryTerms.length) {
            const termLines = opts.glossaryTerms.slice(0, 40).map((term) => {
                const src = String(term.source_term || '').trim();
                const tgt = String(term.target_term || '').trim();
                if (!src || !tgt) return '';
                const extras = [];
                if (term.part_of_speech) extras.push(String(term.part_of_speech).trim());
                if (term.description) extras.push(String(term.description).trim());
                let line = '- "' + src + '" must be translated as "' + tgt + '"';
                if (extras.filter(Boolean).length) line += ' (' + extras.filter(Boolean).join('; ') + ')';
                if (term.usage_note) line += '\n  note: ' + String(term.usage_note).trim();
                if (term.example) line += '\n  example: ' + String(term.example).trim();
                if (Array.isArray(term.prohibited) && term.prohibited.length) {
                    line += '\n  do NOT use: ' + term.prohibited.join(', ');
                }
                return line;
            }).filter(Boolean);
            if (termLines.length) {
                lines.push('Required terminology (binding):', ...termLines);
            }
        }
        if (Array.isArray(opts.context) && opts.context.length) {
            const pairs = opts.context.slice(-6).map((item) => {
                const src = String(item.source_text || item.source || '').trim();
                const tgt = String(item.translated_text || item.translated || '').trim();
                return src && tgt ? src + '  =>  ' + tgt : '';
            }).filter(Boolean);
            if (pairs.length) {
                lines.push('Recent conversation (keep terminology consistent):', ...pairs);
            }
        }
        return lines.filter(Boolean).join('\n');
    }

    /* -------------------------------------------------- chat completion */
    async function chatCompletion(opts) {
        const provider = opts.provider;
        const cfg = providerConfig(provider);
        const name = cfg.name || provider;
        const model = String(opts.model || '').trim();
        const settings = settingsOf(opts.settings);
        const apiKey = String(opts.apiKey || '').trim();
        const systemPrompt = String(opts.systemPrompt || '');
        const userPrompt = String(opts.userPrompt || '');
        const temperature = Number.isFinite(opts.temperature) ? opts.temperature : 0.2;
        const maxTokens = Math.max(64, Math.min(8192, Number(opts.maxTokens) || 2048));
        const timeout = opts.timeoutMs || DEFAULT_TIMEOUT_MS;

        if (!model) return { success: false, error: 'Choose a model for ' + name + ' first.' };
        const missingKey = apiKeyMissing(provider, apiKey);
        if (missingKey) return { success: false, error: missingKey };

        const base = resolveBaseUrl(provider, settings);
        if (!base) return { success: false, error: 'Set a server URL for ' + name + ' in Settings first.' };

        try {
            let text = '';

            if (provider === 'ollama') {
                const headers = { 'Content-Type': 'application/json' };
                if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
                const response = await fetchWithTimeout(base + '/api/chat', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        model,
                        messages: [
                            { role: 'system', content: systemPrompt },
                            { role: 'user', content: userPrompt },
                        ],
                        stream: false,
                        options: { temperature },
                    }),
                }, timeout);
                if (!response.ok) return { success: false, error: await readError(response), engine: 'llm:' + provider };
                const data = await response.json();
                text = (data && data.message && data.message.content) || (data && data.response) || '';
            } else if (provider === 'anthropic') {
                const headers = {
                    'Content-Type': 'application/json',
                    'x-api-key': apiKey,
                    'anthropic-version': '2023-06-01',
                    // Anthropic requires this opt-in header before it will send CORS headers.
                    'anthropic-dangerous-direct-browser-access': 'true',
                };
                const response = await fetchWithTimeout(base + '/messages', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        model,
                        max_tokens: maxTokens,
                        temperature,
                        system: systemPrompt,
                        messages: [{ role: 'user', content: userPrompt }],
                    }),
                }, timeout);
                if (!response.ok) return { success: false, error: await readError(response), engine: 'llm:' + provider };
                const data = await response.json();
                if (Array.isArray(data && data.content)) {
                    text = data.content.map((part) => (part && part.type === 'text' ? part.text : '')).join('');
                }
            } else if (provider === 'gemini') {
                const modelId = model.replace(/^models\//i, '');
                const endpoint = base + '/models/' + encodeURIComponent(modelId) +
                    ':generateContent?key=' + encodeURIComponent(apiKey);
                const response = await fetchWithTimeout(endpoint, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        systemInstruction: systemPrompt ? { parts: [{ text: systemPrompt }] } : undefined,
                        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
                        generationConfig: { temperature, maxOutputTokens: maxTokens },
                    }),
                }, timeout);
                if (!response.ok) return { success: false, error: await readError(response), engine: 'llm:' + provider };
                const data = await response.json();
                const parts = (((data && data.candidates && data.candidates[0]) || {}).content || {}).parts || [];
                text = parts.map((part) => (part && part.text) || '').join('');
            } else {
                // OpenAI-compatible: openai, deepseek, cohere, groq, grok, mistral,
                // perplexity, meta and LM Studio.
                const headers = { 'Content-Type': 'application/json' };
                if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
                const response = await fetchWithTimeout(base + '/chat/completions', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        model,
                        messages: [
                            { role: 'system', content: systemPrompt },
                            { role: 'user', content: userPrompt },
                        ],
                        temperature,
                        max_tokens: maxTokens,
                        stream: false,
                    }),
                }, timeout);
                if (!response.ok) return { success: false, error: await readError(response), engine: 'llm:' + provider };
                const data = await response.json();
                const choice = data && Array.isArray(data.choices) ? data.choices[0] : null;
                let content = choice && choice.message ? choice.message.content : null;
                if (Array.isArray(content)) {
                    content = content.map((part) => (typeof part === 'string' ? part : (part && part.text) || '')).join('');
                }
                text = content || (choice && choice.text) || (data && data.message && data.message.content) || '';
            }

            text = cleanOutput(text);
            if (!text) return { success: false, error: name + ' returned an empty response.', engine: 'llm:' + provider };
            return { success: true, content: text, engine: 'llm:' + provider };
        } catch (error) {
            return {
                success: false,
                error: networkMessage(name, error),
                network_error: true,
                engine: 'llm:' + provider,
            };
        }
    }

    async function translateWithProvider(opts) {
        const provider = opts.provider;
        const systemPrompt = buildTranslationPrompt(opts);
        const text = String(opts.text || '');
        const maxTokens = Math.min(4096, Math.max(256, text.length * 4 + 256));
        const result = await chatCompletion({
            provider,
            model: opts.model,
            apiKey: opts.apiKey,
            settings: opts.settings,
            systemPrompt,
            userPrompt: text,
            temperature: 0.2,
            maxTokens,
            timeoutMs: opts.timeoutMs,
        });
        if (!result.success) {
            return {
                success: false,
                error: result.error,
                network_error: !!result.network_error,
                engine: 'llm:' + provider,
            };
        }
        let translated = result.content;
        let translatedPhonetic = '';
        let sourcePhonetic = '';
        if (opts.includePhonetics && window.Phonetics) {
            const parsed = window.Phonetics.split(translated);
            translated = parsed.text || translated;
            translatedPhonetic = parsed.translatedPhonetic || '';
            sourcePhonetic = parsed.sourcePhonetic || '';
        }
        return {
            success: true,
            translated_text: translated,
            translated_phonetic: translatedPhonetic,
            source_phonetic: sourcePhonetic,
            engine: 'llm:' + provider,
        };
    }

    /* -------------------------------------------------- LibreTranslate */
    async function translateLibre(opts) {
        const settings = settingsOf(opts.settings);
        const url = trimSlash(opts.url !== undefined ? opts.url : settings.libretranslate_url);
        if (!url) {
            return {
                success: false,
                engine: 'libretranslate',
                error: 'No LibreTranslate server URL is configured. Add one in Settings \u2192 External Servers.',
            };
        }
        const target = String(opts.targetLanguage || '').trim();
        if (!target || target === 'auto') {
            return {
                success: false,
                engine: 'libretranslate',
                error: 'LibreTranslate needs a target language. Auto Detect is only valid as a source language.',
            };
        }
        const source = String(opts.sourceLanguage || 'auto').trim() || 'auto';
        let text = String(opts.text || '');

        // LibreTranslate has no prompt, so glossary terms are substituted (same as the Flask server).
        const placeholders = [];
        (Array.isArray(opts.glossaryTerms) ? opts.glossaryTerms : []).forEach((term, index) => {
            const from = String(term.source_term || '').trim();
            const to = String(term.target_term || '').trim();
            if (!from || !to || text.indexOf(from) === -1) return;
            const token = '__GLOSS_' + index + '__';
            text = text.split(from).join(token);
            placeholders.push([token, to]);
        });

        const payload = { q: text, source, target, format: 'text' };
        const key = String((opts.apiKey !== undefined ? opts.apiKey : settings.libretranslate_api_key) || '').trim();
        if (key) payload.api_key = key;

        try {
            const response = await fetchWithTimeout(url + '/translate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            }, opts.timeoutMs || TRANSLATE_LIBRE_TIMEOUT_MS);
            if (!response.ok) {
                return { success: false, engine: 'libretranslate', error: await readError(response) };
            }
            const data = await response.json();
            let translated = String((data && data.translatedText) || '');
            if (!translated) {
                return { success: false, engine: 'libretranslate', error: 'LibreTranslate returned an empty translation.' };
            }
            placeholders.forEach(([token, to]) => {
                translated = translated.split(token).join(to);
            });
            if (placeholders.length) translated = translated.replace(/__GLOSS_\d+__/g, '').trim();
            const detected = data && data.detectedLanguage && data.detectedLanguage.language;
            return {
                success: true,
                translated_text: translated,
                detected_language: detected || null,
                engine: 'libretranslate',
            };
        } catch (error) {
            return {
                success: false,
                engine: 'libretranslate',
                network_error: true,
                error: networkMessage('LibreTranslate', error),
            };
        }
    }

    async function probeLibre(opts) {
        const url = trimSlash((opts && opts.url) || '');
        if (!url) return { ok: false, error: 'No LibreTranslate server URL configured.' };
        const apiKey = String((opts && opts.apiKey) || '').trim();
        try {
            let response = await fetchWithTimeout(url + '/languages', { method: 'GET' }, PROBE_TIMEOUT_MS);
            if (!response.ok && apiKey && (response.status === 401 || response.status === 403)) {
                response = await fetchWithTimeout(
                    url + '/languages?key=' + encodeURIComponent(apiKey),
                    { method: 'GET' },
                    PROBE_TIMEOUT_MS
                );
            }
            if (!response.ok) return { ok: false, error: await readError(response) };
            return { ok: true, error: '' };
        } catch (error) {
            return { ok: false, error: networkMessage('LibreTranslate', error) };
        }
    }

    /* -------------------------------------------------- model listing */
    async function rawModelsRequest(provider, apiKey, settings) {
        const cfg = providerConfig(provider);
        const name = cfg.name || provider;
        const base = resolveBaseUrl(provider, settings);
        if (!base) return { ok: false, error: 'Set a server URL for ' + name + ' first.' };

        if (provider === 'ollama') {
            const headers = {};
            if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
            const response = await fetchWithTimeout(base + '/api/tags', { method: 'GET', headers }, 12000);
            if (!response.ok) return { ok: false, error: await readError(response) };
            const data = await response.json();
            return { ok: true, models: ((data && data.models) || []).map((m) => m && m.name).filter(Boolean) };
        }

        if (provider === 'anthropic') {
            const response = await fetchWithTimeout(base + '/models', {
                method: 'GET',
                headers: {
                    'x-api-key': apiKey,
                    'anthropic-version': '2023-06-01',
                    'anthropic-dangerous-direct-browser-access': 'true',
                },
            }, 12000);
            if (!response.ok) return { ok: false, error: await readError(response) };
            const data = await response.json();
            const list = Array.isArray(data && data.data)
                ? data.data.map((m) => m && m.id)
                : (Array.isArray(data && data.models) ? data.models.map((m) => m && (m.id || m.name)) : []);
            return { ok: true, models: list.filter(Boolean) };
        }

        if (provider === 'gemini') {
            const response = await fetchWithTimeout(
                base + '/models?key=' + encodeURIComponent(apiKey),
                { method: 'GET' },
                12000
            );
            if (!response.ok) return { ok: false, error: await readError(response) };
            const data = await response.json();
            const list = ((data && data.models) || []).map((m) => {
                const value = String((m && m.name) || '');
                return value.indexOf('/') !== -1 ? value.split('/').pop() : value;
            }).filter(Boolean);
            return { ok: true, models: filterChatModels(list) };
        }

        if (provider === 'cohere') {
            const nativeUrl = 'https://api.cohere.ai/v1/models';
            const response = await fetchWithTimeout(nativeUrl, {
                method: 'GET',
                headers: { Authorization: 'Bearer ' + apiKey },
            }, 12000);
            if (!response.ok) return { ok: false, error: await readError(response) };
            const data = await response.json();
            const list = ((data && data.models) || []).map((m) => m && (m.name || m.id)).filter(Boolean);
            return { ok: true, models: filterChatModels(list) };
        }

        if (provider === 'perplexity') {
            // Perplexity's public model list is small and stable; no models endpoint is required.
            return { ok: true, models: fallbackModelsFor('perplexity') };
        }

        const headers = {};
        if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
        const response = await fetchWithTimeout(base + '/models', { method: 'GET', headers }, 12000);
        if (!response.ok) return { ok: false, error: await readError(response) };
        const data = await response.json();
        const source = (data && (data.data || data.models)) || [];
        const list = source.map((m) => m && (m.id || m.name)).filter(Boolean);
        return { ok: true, models: filterChatModels(list) };
    }

    async function listModels(opts) {
        const provider = opts.provider;
        const cfg = providerConfig(provider);
        const apiKey = String(opts.apiKey || '').trim();
        const settings = settingsOf(opts.settings);

        if (provider === 'webllm') {
            const models = ((cfg.models || []).map((m) => m && m.id).filter(Boolean));
            return { models, error: '' };
        }

        const missingKey = apiKeyMissing(provider, apiKey);
        if (missingKey) {
            // Let the user pick a model before adding the key.
            return { models: fallbackModelsFor(provider), error: '' };
        }

        try {
            const result = await rawModelsRequest(provider, apiKey, settings);
            if (result.ok) {
                return { models: uniqueModels(result.models), error: '' };
            }
            return { models: [], error: result.error || 'Could not load models' };
        } catch (error) {
            return { models: [], error: networkMessage(cfg.name || provider, error) };
        }
    }

    async function testProvider(opts) {
        const provider = opts.provider;
        const cfg = providerConfig(provider);
        const apiKey = String(opts.apiKey || '').trim();
        const settings = settingsOf(opts.settings);
        if (provider === 'webllm') return { connected: true, error: '' };

        const missingKey = apiKeyMissing(provider, apiKey);
        if (missingKey) return { connected: false, error: missingKey };

        try {
            if (provider === 'perplexity') {
                // Perplexity has no public /models endpoint; a 1-token request validates the key.
                const base = resolveBaseUrl(provider, settings);
                const response = await fetchWithTimeout(base + '/chat/completions', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: 'Bearer ' + apiKey,
                    },
                    body: JSON.stringify({
                        model: fallbackModelsFor('perplexity')[0] || 'sonar',
                        messages: [{ role: 'user', content: 'ping' }],
                        max_tokens: 1,
                        stream: false,
                    }),
                }, 15000);
                if (!response.ok) return { connected: false, error: await readError(response) };
                return { connected: true, error: '' };
            }
            const result = await rawModelsRequest(provider, apiKey, settings);
            if (result.ok) return { connected: true, error: '' };
            return { connected: false, error: result.error || 'Connection failed' };
        } catch (error) {
            return { connected: false, error: networkMessage(cfg.name || provider, error) };
        }
    }

    /* -------------------------------------------------- cloud STT */
    async function transcribeAudio(opts) {
        const provider = opts.provider;
        const cfg = providerConfig(provider);
        const name = cfg.name || provider;
        const apiKey = String(opts.apiKey || '').trim();
        const missingKey = apiKeyMissing(provider, apiKey);
        if (missingKey) return { success: false, error: missingKey };
        if (!opts.model) return { success: false, error: 'Choose an STT model first.' };
        const base = resolveBaseUrl(provider, settingsOf(opts.settings));
        if (!base) return { success: false, error: 'Set a server URL for ' + name + ' first.' };

        const form = new FormData();
        const mime = (opts.blob && opts.blob.type) || 'audio/webm';
        const filename = mime.indexOf('mp4') !== -1 ? 'recording.mp4'
            : (mime.indexOf('wav') !== -1 ? 'recording.wav' : 'recording.webm');
        form.append('file', opts.blob, filename);
        form.append('model', opts.model);
        if (opts.language && opts.language !== 'auto') {
            form.append('language', String(opts.language).split('-')[0]);
        }

        try {
            const response = await fetchWithTimeout(base + '/audio/transcriptions', {
                method: 'POST',
                headers: { Authorization: 'Bearer ' + apiKey },
                body: form,
            }, opts.timeoutMs || STT_TIMEOUT_MS);
            if (!response.ok) return { success: false, error: await readError(response) };
            const data = await response.json();
            const text = String((data && data.text) || '').trim();
            if (!text) return { success: false, error: name + ' returned an empty transcription.' };
            return { success: true, text };
        } catch (error) {
            return { success: false, error: networkMessage(name + ' STT', error), network_error: true };
        }
    }

    window.LT_PAGES_REMOTE = {
        nativeFetch,
        translateWithProvider,
        translateLibre,
        probeLibre,
        listModels,
        testProvider,
        transcribeAudio,
        chatCompletion,
        resolveBaseUrl,
        fallbackModelsFor,
        providerName,
        buildTranslationPrompt,
        fetchWithTimeout,
    };
})();
