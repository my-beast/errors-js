# Changelog

## 0.3.0 - 2026-12-26

- **A pressed e-mail or phone link no longer leaves with the address or the number.** A URL calls what stands behind
  `mailto:` or `tel:` its "path", so the step before an error held it: `link → anna@example.com`. It now holds the kind
  alone, `link → mailto:`, and so does any link that is no web page's (`sms:`, `whatsapp:`, `data:`, `javascript:`).
  A link to another origin leaves that host alone (`link → wa.me`): its path can be a number or a name as well, and it
  read as a path of your own. Where the host is an IP address or a number somebody typed (`http://040-1234567`,
  `http://tel.040-1234567`), the kind alone. A `fetch` of a `data:` address, whose "path" is the content itself, leaves
  as `data`, and one of a `blob:` as `blob`. The exported `pathOnly()` gives the kind for such addresses too. Nothing
  to set.
- **A stack leaves without the page's query.** A browser names a script that stands in the page itself by the page's
  whole address, `https://app.example.com/reset?token=…:22:11`. The service drops the query and the fragment on
  arrival; now they stay on the page, in a cause's stack and in React's component stack too. Errors group as before,
  but for two in Chrome and Edge that start a new issue, once: an error of a script in the page itself, where the
  page's query or fragment has a `)` in it, and one whose message is over 20,000 characters and full of such addresses.
  Their places could not be read until now.
- **What a promise was rejected with.** The number 0, the text "0" and `Error("0")` all read "Error: 0" until now, and
  nothing told them apart. A report now says what kind of value it was (`reason_type`: `number`, `string`, `undefined`,
  …; a word, never the value) and whose its stack is (`stack_from`): the value's own, or one this SDK made where it
  noticed the error, which Errors no longer shows as the place it broke. A stack that names no place - a browser's own
  "Failed to fetch dynamically imported module" - is called nobody's. Nothing to set. `NaN` and `Infinity` read as such,
  where they read "null": an app that rejects with one gets a new issue for it.
- **What became of an error in React.** Through `reactRootOptions()` a report says whether an error boundary caught it
  (`react_outcome`). An error a boundary caught, and none caught a minute later, is told as both: the second was
  dropped as a repeat, and the app was gone.
- **`currentPage` leaves as a name.** Of an address its query stays on the page, and so do its fragment and a name and
  a password before the domain: they are what somebody typed. A route's pattern leaves whole, its own `?` too
  (`{id?}`, `/:lang?/orders`), and so does a route behind a `#` (`#/orders`). A key in it leaves as its kind, and no
  more than 200 characters leave - the service refused a report with a longer one. What is no name (a route's object, a
  function) is none, and one that throws no longer loses the report. Two things to know if yours gives an address
  with a query: its errors with no line of your own code in the stack start new issues, once, and a filter rule of
  yours that names such a query stops - name the path alone in it.
- **A `maskLabel` that fails is no error of the page.** One that threw did so in the page's own click: the browser told
  the page of an error in it, and the press left no step. The label now leaves starred, there and where `maskLabel`
  gives no text. Nothing to set.
- **A `currentRecording` or an `onReported` that fails costs no report.** The first lost the error it was asked about.
  The second lost the report's reference, and on a page still on an old release the reload that `reloadOldPages`
  promised: the page then stayed as it was and told of no error any more. Nothing to set.
- **A text cut through an emoji no longer costs the report.** Half of one is JSON that the service read nothing of. It
  goes, from a page's reports and a server's.
- A service from before these words ignores them, and a report without them reads "Not recorded".
- **What the browser reports by itself**, as numbers: with `browserReports: true` (off unless asked; a list picks
  among `policy`, `deprecation`, `intervention`) the page counts what its content security policy blocked, the APIs
  the browser will remove and what it refused to do, and posts the counts - never an event, never an issue, never
  against the month. Chrome and Edge also hand over what happened before the SDK ran. What leaves the page is a
  directive and the blocked address's origin, the browser's id and words, and the page's path with its ids starred;
  never a query string, a script sample or a line. Whose code asked is the browser's word; where a call crossed this
  SDK's own `fetch` or `XMLHttpRequest` wrapper the browser names the wrapper, and nothing is said. The config's
  `browser_reports` asks for it from the server. It takes a service that knows `/v1/browser-reports` (an older one
  answers 404, and the page goes on). README: "What the browser reports by itself".
- A key in an error leaves as its kind, `[secret:stripe]`, never the key: Stripe, AWS, GitHub, Slack, OpenAI,
  Anthropic, Google, Telegram and Paddle keys, a private key, a JWT and My Beast's own. The page marks them itself
  now, in the message, the stack, the causes, the steps, the component stack and the tags; on a server, before any
  other rule (a JWT, `[token]` until now, is `[secret:jwt]`). The issue then says which key to rotate. Nothing to set.
- Pages still on an old release: a page that can't load a file of its own code after a deploy removed it (Vite's
  `vite:preloadError`, webpack's and Turbopack's `ChunkLoadError`, a stylesheet, the browsers' words for a failed
  dynamic import) says so once a page load, as `old_page` with its release. Errors gathers them in one issue per
  release a deploy replaced. It takes a service that knows `old_page` (an older one ignores it).
- `reloadOldPages` (off by default) reloads such a page once, guarded per tab in `sessionStorage`; a page someone typed
  into is never reloaded. `onOldPage` tells the app either way, for its own banner.
- Another service's failure, told from your app's own: a page's call to another origin carries its host alone as
  `host` in its step (never an IP address), so a "Failed to fetch" right after a call to Stripe reads as Stripe's.
- `@mybeast/errors/node` (and `/next`): once `install()` runs, the process's `fetch` calls are steps too - the method,
  the host alone, the status and the time; never a path, a query, a body or an IP address. A `fetch` that failed puts
  the host it went to on its error as `call`. The SDK's own calls are left out, a framework's mark on the `fetch` it
  patched stays readable (Next.js does not patch twice), and `http: false` leaves `fetch` alone.
- **Which server.** A Node process's events and check-ins name the server, pod or container they came from: the
  `server` option (`worker-3`), else `MYBEAST_ERRORS_SERVER`, else `os.hostname()`; `false` sends none. A person's own
  computer - the `local` or `development` environment, macOS, Windows - sends none by itself: its host name is often
  its owner's. The edge sends only a name it is given; the browser none. README: "On a server (Node)".
- A UUID stays whole on a server (`@mybeast/errors/node`, `/next`): no rule takes a part of one now. A random one
  whose first group is a 0 and seven digits (1 in 430) left as `[phone]-f2c2-…`, about one in 2,000 as `[card]`, and
  an upper-case one whose last group begins with two letters A-F and two digits (1 in 18) as `…-[iban]` - in a
  message, a step, the context and a path's segment. An e-mail address or a bearer token made of one still goes.
  Nothing to set.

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
