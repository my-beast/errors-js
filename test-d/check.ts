// The README's example, type-checked against types/ through the package's own name (npm run test:types; outside test/, which node --test would run).
import { createErrorReporter, init, type ErrorsConfig } from '@mybeast/errors';

declare const config: ErrorsConfig;
declare const currentComponentName: string | null;
declare function keepOurWords(text: string): string;
declare function createRoot(element: Element, options: object): void;

const client = init(config, { getToken: async () => null });
const errors = createErrorReporter(client, {
    currentPage: () => currentComponentName,
    maskLabel: (text, element) => (element.tagName === 'BUTTON' ? keepOurWords(text) : text),
    privateSelector: '[data-mybeast-private]',
    currentRecording: () => null,
    onReported: ({ reference }) => reference?.toLowerCase(),
    http: false,
    ignoreCalls: ['/sessions/token', 'https://stats.example.com/api/event'],
    console: false,
    tags: { region: 'eu', beta: true, seats: 4 },
    maxReports: 10,
    now: () => Date.now(),
    reloadOldPages: true,
    onOldPage: ({ reloading, why, file }) => (reloading ? undefined : why === 'typed' && file !== null ? file.length : undefined),
    browserReports: ['policy', 'deprecation'],
});
errors.install();
createRoot(document.body, errors.reactRootOptions({ onUncaught: () => undefined }));
errors.navigated(location.href);
client?.setToken('a.b.c');
const reference: string | null = errors.captureException(new Error('x'), { kind: 'manual' });
void reference;

// What the page says and knows besides its errors.
const withCause: string | null = errors.captureException(new Error('x'), { level: 'fatal', tags: { job: 'import' }, fingerprint: ['import', 'failed'] });
const said: string | null = errors.captureMessage('Import finished with gaps', { level: 'warning', tags: { job: 'import' } });
errors.setTag('plan', 'pro');
errors.setTag('plan', null);
errors.setTags({ region: 'eu', seats: 4, gone: undefined });
errors.addBreadcrumb('Opened the wizard', { step: 2, fast: true, note: null });
errors.addBreadcrumb('ui.click', 'legacy form');
errors.uninstall();
void withCause;
void said;
// @ts-expect-error a level the contract does not know
errors.captureMessage('x', { level: 'loud' });
// @ts-expect-error a tag value is a string, a number or a boolean
errors.setTag('x', { nested: 1 });
// @ts-expect-error a call is left out by its address, never by a pattern
createErrorReporter(client, { ignoreCalls: [/token/] });

// The browser's own reports: all three kinds, or a list of them; the config may ask too.
createErrorReporter(client, { browserReports: true });
const asked: boolean = client?.browserReports ?? false;
void asked;
void ({ ...config, browser_reports: true } satisfies ErrorsConfig);
// @ts-expect-error a kind is one of the three
createErrorReporter(client, { browserReports: ['crash'] });
