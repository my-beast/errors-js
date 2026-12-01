// Types of @mybeast/errors/next: the Node reporter, and the handler for Next.js's `onRequestError`.

import type { NodeInitOptions, ServerReporter } from './node.js';

export type { NodeInitOptions, ServerCaptureOptions, ServerReporter } from './node.js';

/** In Next's edge runtime (`NEXT_RUNTIME=edge`) it sends each event at once and keeps no spool; elsewhere it is the Node one. */
export function init(options?: Partial<NodeInitOptions>): ServerReporter;

/** What Next.js hands `onRequestError`: the request (`headers` are never read)... */
export interface NextRequestInfo {
    path: string;
    method: string;
    headers?: unknown;
}

/** ...and where it happened. */
export interface NextErrorContext {
    routerKind?: 'Pages Router' | 'App Router' | string;
    routePath?: string;
    routeType?: 'render' | 'route' | 'action' | 'middleware' | string;
    renderSource?: 'react-server-components' | 'react-server-components-payload' | 'server-rendering' | string;
    revalidateReason?: 'on-demand' | 'stale' | undefined | string;
}

/** The `onRequestError` export of instrumentation.ts. Never throws. */
export function requestErrorHandler(
    errors: Pick<ServerReporter, 'captureException'>,
): (error: unknown, request: NextRequestInfo, context: NextErrorContext) => void;
