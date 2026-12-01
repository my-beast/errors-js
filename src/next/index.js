// @mybeast/errors/next - for a Next.js app's instrumentation.ts:
//
//     import { init, requestErrorHandler } from '@mybeast/errors/next';
//     const errors = init({ url: process.env.MYBEAST_ERRORS_URL, secret: process.env.MYBEAST_ERRORS_SECRET, environment: 'production' });
//     export async function register() { errors.install(); }
//     export const onRequestError = requestErrorHandler(errors);
//
// `init` is the Node one (../node), except in Next's edge runtime: there it is ./edge.js's, which sends at once and
// keeps no spool. The package's `exports` already hand the edge build ./edge.js (condition `edge-light`), so the
// `node:` modules this file reaches never enter it; the check below is for a bundler that does not know the condition.

import { init as initNode } from '../node/index.js';
import { init as initEdge } from './edge.js';

export { requestErrorHandler } from './handler.js';

export function init(options = {}) {
    return globalThis.process?.env?.NEXT_RUNTIME === 'edge' ? initEdge(options) : initNode(options);
}
