// Next.js's `onRequestError` (instrumentation.ts), made from a reporter of this package:
//
//     export const onRequestError = requestErrorHandler(errors);
//
// Next calls it with the error, the request ({path, method, headers}) and a context ({routerKind, routePath, routeType,
// renderSource, revalidateReason}). What it takes: the route's pattern (`/orders/[id]`, never the path with the ids in it),
// the method, the path - and the error's `digest`, the id Next shows the browser too, so the two reports can be matched.
// What it never touches: the headers (cookies and tokens ride there), the body. No `node:` import.

/** Next's `routerKind` ("App Router", "Pages Router") as a tag value. */
function routerTag(kind) {
    const text = String(kind ?? '').toLowerCase();

    return text.includes('app') ? 'app' : text.includes('pages') ? 'pages' : null;
}

/**
 * @param {{captureException: (error: unknown, options?: object) => unknown}} errors
 * @returns {(error: unknown, request: {path?: string, method?: string}, context?: object) => void}
 */
export function requestErrorHandler(errors) {
    return function onRequestError(error, request, context) {
        try {
            const method = typeof request?.method === 'string' && request.method !== '' ? request.method.toUpperCase() : null;
            const route = typeof context?.routePath === 'string' && context.routePath !== '' ? context.routePath : null;
            const tags = {};

            const router = routerTag(context?.routerKind);
            if (router) tags.router = router;
            if (typeof context?.routeType === 'string') tags.route_type = context.routeType;
            if (typeof context?.renderSource === 'string' && context.renderSource !== '') tags.render_source = context.renderSource;
            if (typeof error?.digest === 'string' && error.digest !== '') tags.digest = error.digest;

            errors.captureException(error, {
                handledBy: 'request',
                tags,
                transaction: route ? `${method ?? ''} ${route}`.trim() : undefined,
                request: { method: method ?? undefined, url: typeof request?.path === 'string' ? request.path : undefined, route: route ?? undefined },
            });
        } catch {
            /* an error handler must never throw into Next */
        }
    };
}
