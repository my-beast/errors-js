// How the browser reaches the service. Every request is CORS-simple - a POST with a text/plain body, the public key
// and the token in the query - because the last chunk of a page rides fetch(..., { keepalive: true }), and a request
// that needs a CORS preflight does not survive the page unloading. The service checks Origin itself and keeps the
// query out of its logs.

/** The address of an ingest path (`/v1/…`) with the project's public key and, when there is one, the token. */
export function ingestUrl(base, path, { key, token = null }) {
    const url = new URL(path.replace(/^\/+/, ''), base.endsWith('/') ? base : `${base}/`);
    url.searchParams.set('key', key);
    if (token) url.searchParams.set('t', token);
    return url.toString();
}

/**
 * What is posted, as JSON without half a letter. An emoji is two halves in JavaScript, and a text cut between them ends
 * in one, written `\ud83d` by itself: a service in PHP reads nothing of such a body, and the report was lost.
 */
export function bodyOf(value) {
    return JSON.stringify(value).replace(/\\(?:u(d[89a-f][0-9a-f]{2})|.)/gi, (escape, half) => (half ? '' : escape));
}

/** The fetch options of a CORS-simple POST: no custom header, a safelisted content type. */
export function simplePost(body, { keepalive = false } = {}) {
    return {
        method: 'POST',
        mode: 'cors',
        credentials: 'omit',
        keepalive,
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body,
    };
}
