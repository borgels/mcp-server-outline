# Embedding

Running the tools inside your own application, and what is guaranteed about the token.

## Embedding (`./gateway`)

`mcp-server-outline/gateway` lets a host application run the tools in-process
instead of over MCP, in the same shape as `mcp-server-template`. One process
can run several gateway instances, for example one per tenant.

```ts
import { createOutlineGateway, normalizeOutlineBaseUrl, outlineToolCatalog } from 'mcp-server-outline/gateway';

// Before storing an address a customer typed: throws GatewayConfigError, or returns https://<host>.
const baseUrl = normalizeOutlineBaseUrl(input.address);

const gateway = createOutlineGateway({
  apiToken: tenant.outlineKey,
  baseUrl,
  policy: { enableWrites: true, audit: record => log(record) },
});
const result = await gateway.callTool('search_documents', { query: 'onboarding' }, { caller: 'user-1' });
```

The module exports:

- `createOutlineGateway({ apiToken, baseUrl, fetchImpl?, timeoutMs?, resolveHost?, policy? })`.
  `apiToken` is an Outline API key (sent as `Authorization: Bearer`),
  `baseUrl` the customer's Outline address: Outline Cloud
  (`https://<team>.getoutline.com`, or `https://app.getoutline.com`) or a
  self-hosted https address; the client adds `/api`. Both are required and
  never read from the environment. The gateway reads no `OUTLINE_*` variable
  at all: not `OUTLINE_API_TOKEN`, `OUTLINE_BASE_URL`,
  `OUTLINE_ENABLE_WRITES` (the host's policy decides), `OUTLINE_TIMEOUT_MS`
  (default 30 seconds) or `OUTLINE_AUDIT_LOG`. Every call runs as the user
  who owns the key, with that user's Outline permissions (and the key's
  scopes, where the key has any). Per-person rights are the host's business.
- `normalizeOutlineBaseUrl(url)`: a pure check a host can run before it
  stores an address. It returns `https://<host>` (lower case, no trailing
  slash or dot) or throws `GatewayConfigError` with a message starting
  `Outline address refused:` (`ADDRESS_REFUSED`) that never quotes the value.
  Refused: anything but `https://`, a user name or password, a port, a path,
  a query string or a fragment, an IP address, `localhost` and local or
  single-label names (`.local`, `.internal`, `.lan`, `.home.arpa`, ...).
- `gateway.tools` (the tools enabled on the instance) and
  `gateway.callTool(name, input, { caller, requestId })`. Names are accepted
  with or without the `outline_` prefix. Input is validated with the tool's
  zod schema before anything is sent, and unknown fields are refused. The
  audit records of a call hold `caller` only as an HMAC pseudonym (a
  per-process key) and a request id of the server's own; the host's
  `requestId` is not written. An error is recorded as a fixed code
  (`http_<status>`, `timeout` or `error`), never as its message.
- `outlineGatewayTools`: the definitions (`name` without prefix, `title`,
  `description`, `riskLevel`, `enabledByDefault`, `inputSchema` as JSON
  Schema derived from the zod schema the call is validated with).
- `outlineToolCatalog`: the same tools, deeply frozen, with `upstream` (method
  and path of every Outline request the tool may make) and `broad` (no
  Outline tool is broad).
- `GatewayConfigError`, `KEY_REFUSED`, `ADDRESS_REFUSED`,
  `PRIVATE_ADDRESS_REFUSED` and the types (`OutlineGatewayOptions`,
  `OutlineGateway`, `InstancePolicy`, `AuditSink`, `GatewayToolDefinition`,
  `GatewayToolCatalogEntry`, `GatewayUpstreamOperation`, `GatewayToolResult`,
  `GatewayCallContext` and the JSON types such as `GatewayJsonObject`).

`search_documents` and `list_documents` have a fixed answer form: their catalog
entry has `outputSchema` (JSON Schema, object root), and a successful answer's
`structuredContent` is in that form, every field present, `null` where Outline
gave no value. `total` counts the whole result, `complete` says whether it
covers all of it, and `hasMore` whether there are rows after this page. An
answer that does not fit is passed on as text only, behind a note, with
`isError: true` and no `structuredContent`.

Outline's API is RPC over HTTP: every request is a `POST` to
`/api/<resource>.<method>`, reads included.

| Tool | Risk | Default | Input | Outline requests (on `baseUrl`) |
|---|---|---|---|---|
| `search_capabilities` | read | on | `query?`, `limit?` | none |
| `check_connection` | read | on | none | `POST /api/auth.info` |
| `search_documents` | read | on | `query`, `collectionId?`, `limit?`, `offset?` | `POST /api/documents.search`, `POST /api/collections.list` |
| `list_documents` | read | on | `collectionId?`, `parentDocumentId?`, `updatedSince?`, `limit?`, `offset?` | `POST /api/documents.list`, `POST /api/collections.list` |
| `get_document` | read | on | `id` | `POST /api/documents.info` |
| `list_collections` | read | on | `limit?`, `offset?` | `POST /api/collections.list` |
| `get_collection` | read | on | `id`, `includeStructure?` | `POST /api/collections.info`, `POST /api/collections.documents` |
| `list_comments` | read | on | `documentId`, `limit?`, `offset?` | `POST /api/comments.list` |
| `list_revisions` | read | on | `documentId`, `limit?`, `offset?` | `POST /api/revisions.list` |
| `create_document` | write | off | `collectionId`, `title`, `text?`, `parentDocumentId?`, `publish?` | `POST /api/documents.create` |
| `update_document` | write | off | `id`, `title?`, `text?`, `textMode?` | `POST /api/documents.update` |
| `create_comment` | write | off | `documentId`, `text`, `parentCommentId?` | `POST /api/comments.create` |
| `archive_published_document` | write | off | `id` | `POST /api/documents.info`, `POST /api/documents.archive` |
| `delete_draft` | destructive | off | `id` | `POST /api/documents.info`, `POST /api/documents.list`, `POST /api/comments.list`, `POST /api/documents.delete` |

`check_connection` returns the user's id, name and role and the workspace's
id and name, no email address. `get_document` returns the text as Markdown;
the list tools return documents without their text, and `list_revisions`
returns who saved which title when, without the text of each version. Lists
return `{ items, offset, limit, hasMore }` (at most 100 per page). Results
hold a fixed set of fields per object: share links, policies, email
addresses, avatars and fields Outline adds later are left out.
`create_document` creates a draft unless `publish` is `true`.
`update_document` adds `text` to the end of the document unless `textMode` is
`"replace"`; Outline keeps the earlier version in the document's history.
`archive_published_document` archives a published document (`publishedAt` given, `archivedAt` and `deletedAt` given
as null); it keeps the document and its history and can be restored in Outline, and the answer must show
`archivedAt`. `delete_draft` deletes a draft that was never published to Outline's trash (`documents.delete`
without `permanent`): `publishedAt`, `archivedAt` and `deletedAt` given as null, `collaboratorIds` given with at
most one editor, no child document of any status and no comment; a field left out refuses. It reads the document
again afterwards and answers `deleted: true` only when Outline shows `deletedAt` or answers 404, otherwise
`deleted: 'unknown'`. Comments and published documents are never deleted (a comment is part of a document's
history; a published document is archived instead). There are no tools that restore or move documents, or that
create, change or share collections, and no raw API call. Each tool gets a
client view that refuses any Outline method it does not declare. The MCP
server's own tools (`outline_delete_document`, `outline_manage_collection`,
...) are unchanged.

**Address and network.** Every connection goes only to public addresses:
the host name is resolved and every address must be public unicast
(private, loopback, link-local, carrier-grade NAT, unique local, metadata
and documentation ranges, and IPv4 embedded in IPv6 are refused). With the
built-in fetch the check runs in the connection's own lookup, so the address
checked is the address used (DNS rebinding is checked per connection). With
a host `fetchImpl` the name is checked before every request. A refusal
happens at the call, not at construction, as an error result
`Refused: the Outline address points to a private or local network address.`
(`PRIVATE_ADDRESS_REFUSED`); a name that does not resolve gives
`Network error calling the Outline API (ENOTFOUND).` Redirects are never
followed, and a throttled request (HTTP 429) is not retried.

**Instance policy.** With `policy: { enableWrites, disabledTools, audit }`
the host decides the instance's policy: write tools run only with
`enableWrites: true`; disabled tools are left out of `tools` (and out of
`search_capabilities`) and refused when called; audit records go to `audit`
(none without it). `disabledTools` must name gateway tools. A sink that
throws on a start record refuses the call. Without `policy` the instance uses
the default policy (no writes, no disabled tools, no audit records). Every
call runs in a call scope of its own (AsyncLocalStorage), so a call made from
inside another instance's call never inherits its policy, sink, redactor or
caller. There is no process-wide registry of secrets.

**Results.** A successful result is a short English summary line, a blank
line and the data as compact JSON, exactly equal to `structuredContent`. The
data is redacted twice before it is serialised: credential-shaped text
(Authorization headers, Bearer and Basic values, Outline API keys, JSON Web
Tokens, credential assignments) and the value of credential-named fields are
masked, and the instance's key (exact, encoded, and any piece of 6
characters or more, in strings, keys and the string form of numbers) is
replaced by `‹redacted›`. An answer from Outline that is not JSON is refused.

**Errors.** An error result carries our own English text, never Outline's
response body or message, a redirect's `Location` or the configured address.
An HTTP failure starts with `Outline API request failed with HTTP <status>`,
followed by our own hint (400, 401, 403, 404, 429) and the parsed
`retry-after` where there is one. Other errors start with
`Invalid input for <tool>:`, `Unsupported Outline gateway tool.`,
`Outline API responded with a redirect (HTTP <status>)`,
`Network error calling the Outline API`, `Outline API request timed out after`,
`Outline answered with something that is not JSON`, `Refused: the Outline
address points to a private or local network address.`, or a policy
refusal (`writes are disabled. ...`, `tool is disabled on this instance by
the embedding host: <tool>`). When Outline answered with an HTTP error (a
refused redirect included), the error result also has `failure: { httpStatus, requestId? }`: the status, and
Outline's request id from a response header (`REQUEST_ID_HEADERS` in
`src/errors.ts`) only when it is a hex id of 8 to 64 characters (one run of
hex digits, or groups of four or more joined by single hyphens, as in a
UUID) and does not hold the shape of a personal number. A host can count
failures from it without reading their text. Never the response body,
Outline's error code or message.

**Key admission and the sink check.** A gateway accepts only a key of
printable ASCII (0x21-0x7E) of at least 16 characters that shares no piece of
6 characters with a string literal in `src/` (`src/fixed-corpus.generated.ts`,
kept up to date by a test), with the fixed fallbacks (`src/fallbacks.ts`) or
with the tool list. No text in `src/` shares a piece with the prefix of
Outline's keys and what follows it (a test checks this), so a real Outline
key is never refused for its prefix. A refused key throws
`GatewayConfigError` at construction
(`options.apiToken: A credential was refused: ...`), before anything is built
or sent; the refusal holds no piece of the key, and every error a gateway
throws has no `cause` and a `stack` of only `name: message`. As the very last
step every output (the tool list, each result, each audit record) is checked
in its final form, and one that still holds a piece of the key is replaced by
a fixed fallback. Whether Outline accepts the key is only known at the first
call (`check_connection`: HTTP 401).
