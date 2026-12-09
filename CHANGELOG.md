# Changelog

## Unreleased

- **Which server.** A Node process's events and check-ins name the server, pod or container they came from: the
  `server` option (`worker-3`), else `MYBEAST_ERRORS_SERVER`, else `os.hostname()`; `false` sends none. A person's own
  computer - the `local` or `development` environment, macOS, Windows - sends none by itself: its host name is often
  its owner's. The edge sends only a name it is given; the browser none. README: "On a server (Node)".

## 0.2.1 - 2026-12-08

- A page that `@mybeast/sessions` also records keeps its steps before an error. The recorder's uploads, a chunk every
  5 seconds, are left out like this SDK's own calls: as `http` steps they pushed the page's clicks and calls out of
  the 30 within minutes. Nothing to set. It takes `@mybeast/sessions` 0.1.3 or newer, which says where it uploads
  to.
- `ignoreCalls`: addresses of your own whose calls are no steps either - the route your recorder's token comes from, a
  poll. Each stands for itself and every path under it, compared by origin and path.

## 0.2.0 - 2026-12-02

The browser records more, and the SDK now runs on a server too.

- Steps before an error: every `fetch` and `XMLHttpRequest` the page makes (`http`: method, path with no query, status,
  time) and what it writes to `console.error` and `console.warn` (`console`), each off with `http: false` /
  `console: false`; `addBreadcrumb(message, data?)` for the page's own notes; at most 30 are kept. The older
  `addBreadcrumb(category, message)` still works.
- `error.cause` followed up to 4 deep, sent as `causes`.
- `captureMessage(text, options)`, `captureException(error, { level, tags, fingerprint })`, `setTag`, `setTags` and a
  `tags` option; `uninstall()` for tests.
- A page left open keeps reporting: the same error is sent at most once in 5 minutes, and at most `maxReports` (10) reports
  go in any 5 minutes - both were once per page load.
- `@mybeast/errors/node`: a reporter for a Node 20+ process - a spool of files written before anything is sent, gzip
  batches, uncaught exceptions and unhandled rejections, a check-in every hour, source lines, scrubbed text.
- `@mybeast/errors/next`: the same for a Next.js 15 app, with `requestErrorHandler` for `onRequestError`; the edge
  runtime sends each event at once.

## 0.1.1 - 2026-11-01

The README: releases are staged on npm for a maintainer to approve, and the local try-out is marked as
My Beast's own.

## 0.1.0 - 2026-11-01

The first release.
