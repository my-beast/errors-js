// The README's server examples, type-checked against types/ (no @types/node needed).
import { init, type ServerReporter } from '@mybeast/errors/node';
import { init as initNext, requestErrorHandler } from '@mybeast/errors/next';

declare const env: Record<string, string | undefined>;

const errors: ServerReporter = init({
    url: env.MYBEAST_ERRORS_URL,
    secret: env.MYBEAST_ERRORS_SECRET,
    environment: 'production',
    release: env.RELEASE ?? null,
    server: env.MYBEAST_ERRORS_SERVER ?? false,
    spoolPath: undefined,
    tags: { region: 'eu' },
    quiet: false,
    appRoot: '/srv/app',
});
errors.install();
const reference: string | null = errors.captureException(new Error('x'), {
    level: 'fatal',
    tags: { a: 'b' },
    fingerprint: ['x'],
    transaction: 'POST /orders/[id]',
    request: { method: 'POST', url: '/orders/17?x=1', route: '/orders/[id]' },
    subject: 'user:42',
    account: 'acme',
    internal: false,
    contexts: { socket: { open: 3 } },
});
errors.captureMessage('text', { level: 'warning' });
errors.addBreadcrumb('connected', { peer: 'eu-1' });
errors.setTag('plan', 'pro');
errors.setTags({ seats: 4 });
void reference;
void (async () => {
    const sent: number = await errors.flush();
    void sent;
})();
errors.close();
// @ts-expect-error a level the contract does not know
errors.captureMessage('x', { level: 'loud' });

const next = initNext({ url: env.MYBEAST_ERRORS_URL, secret: env.MYBEAST_ERRORS_SECRET, environment: 'production', release: env.RELEASE });
export async function register() {
    next.install();
}
export const onRequestError = requestErrorHandler(next);
onRequestError(new Error('x'), { path: '/orders/17', method: 'GET', headers: {} }, { routerKind: 'App Router', routePath: '/orders/[id]', routeType: 'render', renderSource: 'server-rendering' });
