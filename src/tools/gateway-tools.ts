import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import {
  DELETE_TOOL_ANNOTATIONS,
  GATEWAY_CAPABILITIES,
  READ_TOOL_ANNOTATIONS,
  searchCapabilities,
  WRITE_TOOL_ANNOTATIONS,
} from '../outline/capabilities.js';
import { archiveDocument, deleteDraft } from '../outline/deletes.js';
import type { OutlineClient } from '../outline/client.js';
import {
  collection,
  collectionNamesOf,
  comment,
  connection,
  dataOf,
  documentRow,
  documentSummary,
  documentWithText,
  hasNextPath,
  itemsOf,
  page,
  revision,
  searchRow,
  structure,
  totalOf,
} from '../outline/gateway-data.js';
import { listDocumentsOutputShape, searchDocumentsOutputShape } from '../outline/fixed-forms.js';
import { currentOfferedTools } from '../outline/scope.js';
import { json, run } from './outline.js';

/**
 * The tools of the embedded gateway (src/gateway.ts). They run as the API
 * key's own user under the host's policy. The MCP server's own tools
 * (src/tools/outline.ts) are unchanged; the gateway has narrower tools with
 * their own names. It archives a published document and deletes an
 * unpublished draft without history (src/outline/deletes.ts), and has none
 * that deletes comments or published documents, moves documents or manages
 * collections or permissions.
 *
 * Every Outline method a tool may call is listed here (GATEWAY_UPSTREAM), and
 * each tool gets a view of the client that refuses any other method.
 */
export const GATEWAY_UPSTREAM: Readonly<Record<string, readonly string[]>> = {
  search_capabilities: [],
  check_connection: ['auth.info'],
  // collections.list gives the collection names of the documents in the answer.
  search_documents: ['documents.search', 'collections.list'],
  list_documents: ['documents.list', 'collections.list'],
  get_document: ['documents.info'],
  list_collections: ['collections.list'],
  get_collection: ['collections.info', 'collections.documents'],
  list_comments: ['comments.list'],
  list_revisions: ['revisions.list'],
  create_document: ['documents.create'],
  update_document: ['documents.update'],
  create_comment: ['comments.create'],
  archive_published_document: ['documents.info', 'documents.archive'],
  delete_draft: ['documents.info', 'documents.list', 'comments.list', 'documents.delete'],
};

/** A view of the client that calls only the Outline methods the tool declares. */
function restricted(client: OutlineClient, tool: string): OutlineClient {
  const allowed = new Set(GATEWAY_UPSTREAM[tool] ?? []);
  const call = async <T>(method: string, body: Record<string, unknown> = {}): Promise<T> => {
    if (!allowed.has(method)) {
      throw new Error(`Tool ${tool} attempted an Outline request it does not declare; refused.`);
    }
    return client.call<T>(method, body);
  };
  const listAll = async () => {
    throw new Error(`Tool ${tool} attempted an Outline request it does not declare; refused.`);
  };
  return Object.assign(Object.create(client) as OutlineClient, { call, listAll });
}

/** An Outline id: a UUID, or a document's url slug ("title-abc123"). */
const idSchema = z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9-]+$/);
const pageShape = {
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).max(100_000).default(0),
};

const SINCE_FORM = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-](\d{2}):(\d{2})))?$/;

/**
 * Whether updatedSince names a real day and time: no 31 February (Date.parse would roll it over into March), hours
 * up to 23, minutes and seconds up to 59, and an offset of at most 14 hours.
 */
function isRealTime(value: string): boolean {
  const parts = SINCE_FORM.exec(value);
  if (!parts) return false;
  const [year, month, day] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return false;
  const [hour, minute, second, offsetHour, offsetMinute] = [4, 5, 6, 7, 8].map(i => Number(parts[i] ?? 0));
  if (hour! > 23 || minute! > 59 || second! > 59 || offsetHour! > 14 || offsetMinute! > 59) return false;
  return Number.isFinite(Date.parse(value.length === 10 ? `${value}T00:00:00Z` : value));
}

/**
 * updatedSince: a date (YYYY-MM-DD, from 00:00 UTC that day) or an ISO 8601 time with an offset
 * (2026-12-14T00:00:00+01:00).
 */
const sinceSchema = z
  .string()
  .trim()
  .regex(SINCE_FORM)
  .refine(isRealTime, 'Not a valid date or time.')
  .describe('Only documents updated since this date (YYYY-MM-DD, UTC) or time (ISO 8601 with offset).');

/** updatedSince as an ISO 8601 time in UTC. */
function sinceTime(value: string): string {
  return new Date(value.length === 10 ? `${value}T00:00:00Z` : value).toISOString();
}

/** Pages of 100, at most this many, when counting the documents updated since a time: up to 1,000 documents. */
const SINCE_PAGE_SIZE = 100;
const SINCE_MAX_PAGES = 10;

/**
 * The documents updated from `since` to `until`, newest first, read page by page in Outline's own order (updatedAt,
 * newest first) until a document is older, Outline has no more, or the page limit is reached. A document updated after
 * `until` (while the pages were read) is skipped, so every row and the count fall in the period. A document seen
 * twice (an update moved the pages while they were read) is counted once. complete is false when the page limit is
 * reached first, or when the pages moved (a document may then have been missed).
 */
async function updatedSince(
  outline: OutlineClient,
  filter: Record<string, unknown>,
  since: number,
  until: number,
): Promise<{ matched: unknown[]; complete: boolean }> {
  const matched: unknown[] = [];
  const seen = new Set<string>();
  let moved = false;
  for (let pageNo = 0; pageNo < SINCE_MAX_PAGES; pageNo += 1) {
    const offset = pageNo * SINCE_PAGE_SIZE;
    const answer = await outline.call('documents.list', { ...filter, limit: SINCE_PAGE_SIZE, offset });
    const docs = itemsOf(answer);
    for (const doc of docs) {
      const updatedAt = Date.parse(String((doc as { updatedAt?: unknown } | null)?.updatedAt));
      if (!Number.isFinite(updatedAt) || updatedAt > until) continue;
      if (updatedAt < since) return { matched, complete: !moved };
      const id = (doc as { id?: unknown }).id;
      if (typeof id === 'string') {
        if (seen.has(id)) {
          moved = true;
          continue;
        }
        seen.add(id);
      }
      matched.push(doc);
    }
    // The end: a short page, no next page, or Outline's total reached (Outline gives a nextPath on its last page too).
    const total = totalOf(answer);
    if (!hasNextPath(answer) || docs.length < SINCE_PAGE_SIZE || (total !== null && offset + docs.length >= total)) {
      return { matched, complete: !moved };
    }
  }
  return { matched, complete: false };
}

/**
 * The collection names for the documents in an answer, from one page of collections.list. A name that cannot be
 * read is left out (collectionName null); the answer itself does not depend on it.
 */
async function collectionNames(outline: OutlineClient): Promise<Map<string, string>> {
  try {
    return collectionNamesOf(await outline.call('collections.list', { limit: 100, offset: 0 }));
  } catch {
    return new Map();
  }
}

/**
 * The page fields of a fixed-form answer. hasMore: from Outline's total when it gives one, otherwise from its next
 * page. complete: the total is known, or there is nothing after this page.
 */
function pageOf(answer: unknown, offset: number, limit: number, count: number) {
  const outlineTotal = totalOf(answer);
  const hasMore = outlineTotal !== null ? offset + count < outlineTotal : hasNextPath(answer) && count >= limit;
  // Without Outline's total, the count is known only from a last page that is not empty (or the first page).
  const total = outlineTotal ?? (hasMore || (count === 0 && offset > 0) ? null : offset + count);
  return { offset, limit, hasMore, total, complete: total !== null };
}

export function registerOutlineGatewayTools(server: McpServer, client: OutlineClient): void {
  const view = (tool: string) => restricted(client, tool);
  // Policy, audit and the result as JSON text, as in the MCP server's tools.
  const audited = (tool: string, input: unknown, call: () => Promise<unknown>) =>
    run(`outline_${tool}`, input, async () => json(await call()));

  server.registerTool(
    'outline_search_capabilities',
    {
      title: 'Search Outline capabilities',
      inputSchema: {
        query: z.string().trim().max(500).default(''),
        limit: z.number().int().min(1).max(50).default(20),
      },
      annotations: READ_TOOL_ANNOTATIONS,
    },
    async input =>
      audited('search_capabilities', input, async () => {
        const offered = currentOfferedTools() ?? new Set<string>();
        return searchCapabilities(
          input.query,
          input.limit,
          GATEWAY_CAPABILITIES.filter(capability => offered.has(capability.id)),
        );
      }),
  );

  server.registerTool(
    'outline_check_connection',
    { title: 'Check Outline connection', inputSchema: {}, annotations: READ_TOOL_ANNOTATIONS },
    async input => audited('check_connection', input, async () => connection(await view('check_connection').call('auth.info'))),
  );

  server.registerTool(
    'outline_search_documents',
    {
      title: 'Search Outline documents',
      inputSchema: { query: z.string().trim().min(1).max(1000), collectionId: idSchema.optional(), ...pageShape },
      outputSchema: searchDocumentsOutputShape,
      annotations: READ_TOOL_ANNOTATIONS,
    },
    async input =>
      audited('search_documents', input, async () => {
        const outline = view('search_documents');
        const answer = await outline.call('documents.search', {
          query: input.query,
          ...(input.collectionId ? { collectionId: input.collectionId } : {}),
          limit: input.limit,
          offset: input.offset,
        });
        const hits = itemsOf(answer);
        const names = hits.length > 0 ? await collectionNames(outline) : new Map<string, string>();
        const items = hits.map(hit => searchRow(hit, names));
        return {
          query: input.query,
          collectionId: input.collectionId ?? null,
          items,
          ...pageOf(answer, input.offset, input.limit, items.length),
        };
      }),
  );

  server.registerTool(
    'outline_list_documents',
    {
      title: 'List Outline documents',
      inputSchema: {
        collectionId: idSchema.optional(),
        parentDocumentId: idSchema.optional(),
        updatedSince: sinceSchema.optional(),
        ...pageShape,
      },
      outputSchema: listDocumentsOutputShape,
      annotations: READ_TOOL_ANNOTATIONS,
    },
    async input =>
      audited('list_documents', input, async () => {
        const outline = view('list_documents');
        const filter = {
          ...(input.collectionId ? { collectionId: input.collectionId } : {}),
          ...(input.parentDocumentId ? { parentDocumentId: input.parentDocumentId } : {}),
          sort: 'updatedAt',
          direction: 'DESC',
        };
        const scope = { collectionId: input.collectionId ?? null, parentDocumentId: input.parentDocumentId ?? null };
        if (input.updatedSince === undefined) {
          const answer = await outline.call('documents.list', { ...filter, limit: input.limit, offset: input.offset });
          const docs = itemsOf(answer);
          const names = docs.length > 0 ? await collectionNames(outline) : new Map<string, string>();
          const items = docs.map(doc => documentRow(doc, names));
          return { ...scope, period: null, items, ...pageOf(answer, input.offset, input.limit, items.length) };
        }
        const from = sinceTime(input.updatedSince);
        const to = new Date().toISOString();
        const { matched, complete } = await updatedSince(outline, filter, Date.parse(from), Date.parse(to));
        const shown = matched.slice(input.offset, input.offset + input.limit);
        const names = shown.length > 0 ? await collectionNames(outline) : new Map<string, string>();
        return {
          ...scope,
          period: { from, to },
          items: shown.map(doc => documentRow(doc, names)),
          offset: input.offset,
          limit: input.limit,
          hasMore: matched.length > input.offset + input.limit || !complete,
          total: matched.length,
          complete,
        };
      }),
  );

  server.registerTool(
    'outline_get_document',
    {
      title: 'Get Outline document',
      inputSchema: { id: idSchema.describe('Document id or url slug.') },
      annotations: READ_TOOL_ANNOTATIONS,
    },
    async input =>
      audited('get_document', input, async () =>
        documentWithText(dataOf(await view('get_document').call('documents.info', { id: input.id }))),
      ),
  );

  server.registerTool(
    'outline_list_collections',
    { title: 'List Outline collections', inputSchema: { ...pageShape }, annotations: READ_TOOL_ANNOTATIONS },
    async input =>
      audited('list_collections', input, async () => {
        const answer = await view('list_collections').call('collections.list', { limit: input.limit, offset: input.offset });
        return page(answer, input.offset, input.limit, collection);
      }),
  );

  server.registerTool(
    'outline_get_collection',
    {
      title: 'Get Outline collection',
      inputSchema: { id: idSchema, includeStructure: z.boolean().default(false) },
      annotations: READ_TOOL_ANNOTATIONS,
    },
    async input =>
      audited('get_collection', input, async () => {
        const outline = view('get_collection');
        const info = collection(dataOf(await outline.call('collections.info', { id: input.id })));
        if (!input.includeStructure) {
          return info;
        }
        return { ...info, structure: structure(dataOf(await outline.call('collections.documents', { id: input.id }))) };
      }),
  );

  server.registerTool(
    'outline_list_comments',
    {
      title: 'List Outline comments',
      inputSchema: { documentId: idSchema, ...pageShape },
      annotations: READ_TOOL_ANNOTATIONS,
    },
    async input =>
      audited('list_comments', input, async () => {
        const answer = await view('list_comments').call('comments.list', {
          documentId: input.documentId,
          limit: input.limit,
          offset: input.offset,
        });
        return page(answer, input.offset, input.limit, comment);
      }),
  );

  server.registerTool(
    'outline_list_revisions',
    {
      title: 'List Outline revisions',
      inputSchema: { documentId: idSchema, ...pageShape },
      annotations: READ_TOOL_ANNOTATIONS,
    },
    async input =>
      audited('list_revisions', input, async () => {
        const answer = await view('list_revisions').call('revisions.list', {
          documentId: input.documentId,
          limit: input.limit,
          offset: input.offset,
        });
        return page(answer, input.offset, input.limit, revision);
      }),
  );

  server.registerTool(
    'outline_create_document',
    {
      title: 'Create Outline document',
      inputSchema: {
        collectionId: idSchema,
        title: z.string().trim().min(1).max(255),
        text: z.string().max(500_000).default('').describe('Markdown.'),
        parentDocumentId: idSchema.optional(),
        publish: z.boolean().default(false),
      },
      annotations: WRITE_TOOL_ANNOTATIONS,
    },
    async input =>
      audited('create_document', input, async () =>
        documentSummary(
          dataOf(
            await view('create_document').call('documents.create', {
              collectionId: input.collectionId,
              title: input.title,
              text: input.text,
              ...(input.parentDocumentId ? { parentDocumentId: input.parentDocumentId } : {}),
              publish: input.publish,
            }),
          ),
        ),
      ),
  );

  server.registerTool(
    'outline_update_document',
    {
      title: 'Update Outline document',
      inputSchema: {
        id: idSchema.describe('Document id or url slug.'),
        title: z.string().trim().min(1).max(255).optional(),
        text: z.string().min(1).max(500_000).optional().describe('Markdown.'),
        textMode: z.enum(['append', 'replace']).default('append'),
      },
      annotations: WRITE_TOOL_ANNOTATIONS,
    },
    async input =>
      audited('update_document', input, async () => {
        if (input.title === undefined && input.text === undefined) {
          throw new Error('Give title, text or both to update the document.');
        }
        return documentSummary(
          dataOf(
            await view('update_document').call('documents.update', {
              id: input.id,
              ...(input.title !== undefined ? { title: input.title } : {}),
              ...(input.text !== undefined ? { text: input.text, append: input.textMode === 'append' } : {}),
            }),
          ),
        );
      }),
  );

  server.registerTool(
    'outline_create_comment',
    {
      title: 'Comment on Outline document',
      inputSchema: {
        documentId: idSchema,
        text: z.string().trim().min(1).max(10_000).describe('Markdown.'),
        parentCommentId: idSchema.optional(),
      },
      annotations: WRITE_TOOL_ANNOTATIONS,
    },
    async input =>
      audited('create_comment', input, async () =>
        comment(
          dataOf(
            await view('create_comment').call('comments.create', {
              documentId: input.documentId,
              text: input.text,
              ...(input.parentCommentId ? { parentCommentId: input.parentCommentId } : {}),
            }),
          ),
        ),
      ),
  );

  server.registerTool(
    'outline_archive_published_document',
    {
      title: 'Archive Outline document',
      inputSchema: { id: idSchema.describe('Document id or url slug.') },
      annotations: WRITE_TOOL_ANNOTATIONS,
    },
    async input => audited('archive_published_document', input, async () => archiveDocument(view('archive_published_document'), input)),
  );

  server.registerTool(
    'outline_delete_draft',
    {
      title: 'Delete Outline draft',
      inputSchema: { id: idSchema.describe('Document id or url slug.') },
      annotations: DELETE_TOOL_ANNOTATIONS,
    },
    async input => audited('delete_draft', input, async () => deleteDraft(view('delete_draft'), input)),
  );
}
