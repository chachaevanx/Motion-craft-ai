'use strict';

(function () {
    const config = window.MOTIONCRAFT_CONFIG;

    if (!config || !config.API_BASE_URL) {
        console.error('MotionCraft AI configuration is missing.');
        return;
    }

    const API_BASE_URL = config.API_BASE_URL.replace(/\/+$/, '');
    const TOKEN_KEY = 'motioncraft_access_token';

    function getToken() {
        return sessionStorage.getItem(TOKEN_KEY);
    }

    function setToken(token) {
        if (typeof token !== 'string' || !token.trim()) {
            throw new Error('A valid access token is required.');
        }

        sessionStorage.setItem(TOKEN_KEY, token);
    }

    function clearToken() {
        sessionStorage.removeItem(TOKEN_KEY);
    }

    async function request(path, options = {}) {
        if (typeof path !== 'string' || !path.startsWith('/')) {
            throw new Error('API path must start with /.');
        }

        const headers = new Headers(options.headers || {});
        const token = getToken();

        if (token) {
            headers.set('Authorization', `Bearer ${token}`);
        }

        if (
            options.body !== undefined &&
            !(options.body instanceof FormData) &&
            !headers.has('Content-Type')
        ) {
            headers.set('Content-Type', 'application/json');
        }

        const response = await fetch(API_BASE_URL + path, {
            ...options,
            headers
        });

        const contentType = response.headers.get('content-type') || '';

        const data = contentType.includes('application/json')
            ? await response.json()
            : await response.text();

        if (!response.ok) {
            const message =
                data && typeof data === 'object' && data.message
                    ? data.message
                    : `Request failed (${response.status}).`;

            const error = new Error(message);
            error.status = response.status;
            error.data = data;
            throw error;
        }

        return data;
    }

    window.MotionCraftAPI = Object.freeze({
        request,
        getToken,
        setToken,
        clearToken,
        isSignedIn: () => Boolean(getToken())
    });
})();
  
