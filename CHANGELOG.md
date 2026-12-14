# Changelog

## 0.7.0 (2026-12-14)

- Gateway: `search_documents` and `list_documents` have a fixed answer form
  (`outputSchema` in the tool catalog and the tool definitions), so a host can
  check each answer and show it as a card. Every field is always present, `null`
  where Outline gave no value. Each row has the collection name (one
  `collections.list` call; `null` when it cannot be read), the last update and
  who made it. `total` is the number of rows in the whole result (Outline's
  `pagination.total`, or counted), `complete` says whether it covers all of it,
  and `hasMore` whether there are rows after this page.
- Gateway: the search context is plain text; Outline's highlight markup is removed.
- Gateway: `list_documents` takes `updatedSince` (a date, `YYYY-MM-DD` from
  00:00 UTC, or an ISO 8601 time with offset) and then lists and counts only the
  documents updated since then, reading up to 1,000 documents in Outline's own
  order; beyond that `complete` is false. The answer gives the `period`, and a
  document updated after its end is left out. An impossible date such as
  2026-02-31 is refused.
- Gateway: an answer that does not fit its form is passed on as text only, behind
  a note that the call succeeded, without `structuredContent`.

## 0.6.1 (2026-11-30)

- CI and publish workflows check out the code with `persist-credentials: false`,
  so the GitHub token is not left in the checkout. No change to the server itself.

## 0.6.0 (2026-11-29)

- Gateway: `archive_published_document` (write) archives a published document
  that is not archived or deleted; Outline keeps it and its history and can
  restore it, and the answer must show `archivedAt`.
- Gateway: `delete_draft` (`riskLevel: 'destructive'`) deletes a draft that
  was never published, to Outline's trash, after reading that it has at most
  one editor, no child documents of any status and no comments; a field left
  out refuses. It reads the document again and answers `deleted: true` only
  when Outline shows it deleted or gone, otherwise `deleted: 'unknown'`.
- Comments and published documents get no delete tool: a comment is part of
  a document's history, and a published document is archived instead.

## 0.5.1 (2026-11-21)

- Licensor and copyright holder corrected to Borgels Services ApS in `LICENSE`,
  `NOTICE` and `CONTRIBUTING.md`. The license is unchanged (FSL-1.1-ALv2).

## 0.5.0 (2026-11-21)

- License changed from Apache-2.0 to the Functional Source License, Version 1.1,
  ALv2 Future License (FSL-1.1-ALv2). You may read, run, modify and use the code
  internally and contribute changes; offering it as a competing commercial
  product or service is not allowed. Each version becomes Apache-2.0 two years
  after its release. Versions released before 0.5.0 remain under Apache-2.0
  (see `NOTICE`).

## 0.4.1 (2026-11-21)

- A refused redirect from Outline is an HTTP answer from Outline too: its
  gateway error result now also has `failure: { httpStatus, requestId? }`.

## 0.4.0 (2026-11-21)

- Gateway error results carry failure metadata: when Outline answered with
  an HTTP error, the result has `failure: { httpStatus, requestId? }`, so a
  host can count failures by status without reading their text.
  `requestId` is the vendor's own id from a response header
  (`REQUEST_ID_HEADERS`; Outline documents none, so the common list), kept
  only when it is a hex id of 8 to 64 characters (one run of hex digits, or
  groups of four or more joined by single hyphens, as in a UUID) and does not
  hold the shape of a personal number. It is checked again after redaction,
  so an id that shared a piece with the key is dropped. Never the body, the
  vendor's error code or message. The shared helpers are in `src/errors.ts`
  (`vendorRequestId`, `requestIdFrom`, `failureMetadata`).

## 0.3.0 (2026-11-20)

The gateway entry point (`./gateway`) in the shape of `mcp-server-template`,
for hosts that run one instance per tenant in a shared process.

### Changes

- `createOutlineGateway({ apiToken, baseUrl, fetchImpl?, timeoutMs?, resolveHost?, policy? })`:
  the API key and the customer's Outline address are required and never read
  from the environment; the gateway reads no `OUTLINE_*` variable.
- `normalizeOutlineBaseUrl(url)`: https and a public host name only (no user
  info, port, path, query or fragment, no IP address or local name). Every
  connection of a gateway goes only to public addresses, checked by DNS per
  connection (built-in fetch) or before every request (host fetch).
- Tools: reads `search_capabilities`, `check_connection`, `search_documents`,
  `list_documents`, `get_document`, `list_collections`, `get_collection`,
  `list_comments`, `list_revisions`; writes (off by default)
  `create_document` (a draft unless `publish`), `update_document` (adds text
  to the end unless `textMode: "replace"`), `create_comment`. No delete,
  archive, move, collection or sharing tools, no raw API call. Results hold a
  fixed set of fields per object (no email addresses, policies or share
  links).
- `outlineToolCatalog`: deeply frozen, with `inputSchema` from the strict zod
  schema, `upstream` and `broad`.
- Key admission (real `ol_api_` keys are accepted), host policy
  `{ enableWrites, disabledTools, audit }`, call scopes, redaction per
  instance, the sink check and sealed construction errors, as in the
  template.
- Errors are our own text: `Outline API request failed with HTTP <status>`
  with our hint and `retry-after`; Outline's error bodies are no longer read,
  also in the MCP server. Redirects, network failures and timeouts are worded
  by us and quote neither the address nor the redirect's `Location`.
- The audit records an error as a fixed code (`http_<status>`, `timeout`,
  `error`) instead of its message, also in the MCP server.
- Published to npm and the MCP Registry from tagged releases.

### Upgrade notes

- Node 22.19 or later (the gateway uses `undici` and `ipaddr.js`).
- MCP server error texts no longer include Outline's error message or the
  redirect target.

## 0.2.0 (2026-11-16)

HTTP transport hardening, upstream client hardening and dependency updates.

- The HTTP transport refuses to start on a non-loopback bind address, or with
  `MCP_ALLOW_ANY_ORIGIN=true`, unless `MCP_HTTP_TOKEN` is set.
  `MCP_HTTP_ALLOW_UNAUTHENTICATED=true` overrides this explicitly.
- `MCP_HTTP_TOKEN` must be at least 32 printable ASCII characters.
- `PORT`, `MCP_MAX_BODY_BYTES`, `OUTLINE_TIMEOUT_MS` and boolean flags are
  validated at startup; invalid values stop the server instead of silently
  disabling a limit.
- Failed authentication is throttled per client address (HTTP 429 with
  `Retry-After`); valid tokens are never throttled. New variables
  `MCP_AUTH_FAILURE_LIMIT` (default 20, `0` disables) and
  `MCP_AUTH_FAILURE_WINDOW_MS` (default 60000).
- `Host` header check on loopback binds; new variable `MCP_ALLOWED_HOSTS`.
- HTTP 401 carries `WWW-Authenticate: Bearer`; invalid JSON gets HTTP 400
  (JSON-RPC parse error) instead of 500; oversized bodies get 413 before
  being read.
- New unauthenticated `GET /healthz`; graceful shutdown on SIGTERM/SIGINT.
- Requests to Outline use `redirect: 'manual'`: a redirect is reported as an
  error and the token and request body are never re-sent to another location.
- Error bodies are read up to 64 KB; upstream text in errors is redacted
  (including the configured token by value) before it is shortened, and error
  URLs no longer include the query string.
- The HTTP transport checks the Outline client configuration
  (`OUTLINE_BASE_URL`, `OUTLINE_TIMEOUT_MS`) at startup and exits if it is
  invalid.
- Images are published only after CI passes, from `main` and `v*` tags, with
  SBOM and provenance attestations.
- Tool descriptions and examples refer to Outline generically.
- The server reports the package version.
- Dependency updates (`@modelcontextprotocol/sdk` 1.32, `zod` 4.6) and
  overrides for patched transitive packages.

Upgrade notes: deployments that bind to `0.0.0.0` must set `MCP_HTTP_TOKEN`
(32+ characters) or the server exits at startup. Check that numeric variables
hold plain integers. A server bound to a loopback address behind a reverse
proxy that forwards the public `Host` header now answers 403 on `/mcp` until
that host name is listed in `MCP_ALLOWED_HOSTS`.

## 0.1.0

Initial release.

- 16 tools against the Outline (wiki) API: ranked search with snippets, list/get
  documents (incl. markdown export, drafts/archived/trash), collections (+ structure),
  comments, revisions, whoami; write tools for create/update/move/archive/soft-delete
  documents, comments, and create/update collections.
- All-POST RPC client (/api/<resource>.<method>) with 429 Retry-After backoff and
  bounded pagination.
- Writes gated behind OUTLINE_ENABLE_WRITES. Destructive/cascading ops
  (collections.delete, permanent document delete, empty_trash, user delete) are
  deliberately NOT exposed; document delete is soft-delete to Trash only.
