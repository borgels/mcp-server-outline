// The fixed answer forms (outputSchema) of search_documents and list_documents: the catalog declares them, each
// answer fits them as a host checks it (Ajv, strict), the totals and `complete` are right, and an answer that does not
// fit goes on as text only. All data is invented.
import { Ajv } from 'ajv';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOutlineGateway, outlineToolCatalog, type GatewayToolResult } from '../src/gateway.js';
import { plainContext } from '../src/outline/gateway-data.js';
import { inventedOutlineKey } from './invented-keys.js';

const TOKEN = inventedOutlineKey(11);
const BASE = 'https://demo-firma.getoutline.com';
const resolveHost = vi.fn(async () => ['93.184.216.34']); // A public unicast test address, never contacted. hygiene:allow

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
}

type Body = Record<string, unknown>;

function outline(answer: (method: string, body: Body) => unknown) {
  return vi.fn<typeof fetch>(async (url, init) => {
    const method = new URL(String(url)).pathname.replace(/^\/api\//, '');
    return jsonResponse(answer(method, JSON.parse(String(init?.body ?? '{}')) as Body));
  });
}

function gateway(fetchImpl: typeof fetch) {
  return createOutlineGateway({ apiToken: TOKEN, baseUrl: BASE, fetchImpl, resolveHost });
}

function calls(fetchImpl: ReturnType<typeof outline>): Array<[string, Body]> {
  return fetchImpl.mock.calls.map(([url, init]) => [
    new URL(String(url)).pathname.replace(/^\/api\//, ''),
    JSON.parse(String(init?.body ?? '{}')) as Body,
  ]);
}

const PERSON = { id: 'u1', name: 'Mette Demo', email: 'mette@example.com', avatarUrl: 'https://example.com/a.png' };

function doc(n: number, updatedAt: string, extra: Body = {}): Body {
  return {
    id: `d${n}`,
    urlId: `slug${n}`,
    title: `Dokument ${n}`,
    text: '# Tekst der ikke vises',
    url: `/doc/dokument-${n}-slug${n}`,
    collectionId: 'c1',
    parentDocumentId: null,
    createdAt: '2026-10-01T08:00:00.000Z',
    updatedAt,
    publishedAt: '2026-10-01T08:00:00.000Z',
    createdBy: PERSON,
    updatedBy: PERSON,
    collaboratorIds: ['u1'],
    ...extra,
  };
}

const COLLECTIONS = { data: [{ id: 'c1', name: 'Personalehåndbog', sharing: true }], pagination: {} };

const ajv = new Ajv({ strict: true, allErrors: true });

function formOf(name: string) {
  const schema = outlineToolCatalog.find(tool => tool.name === name)?.outputSchema;
  expect(schema, name).toBeDefined();
  return ajv.compile(JSON.parse(JSON.stringify(schema)) as object);
}

function fits(name: string, result: GatewayToolResult): void {
  expect(result.isError).toBeUndefined();
  const validate = formOf(name);
  expect(validate(result.structuredContent), JSON.stringify(validate.errors)).toBe(true);
}

describe('fixed answer forms in the catalog', () => {
  it('declares an object outputSchema for search_documents and list_documents only', () => {
    const withForm = outlineToolCatalog.filter(tool => tool.outputSchema !== undefined).map(tool => tool.name);
    expect(withForm).toEqual(['search_documents', 'list_documents']);
    for (const name of withForm) {
      const schema = outlineToolCatalog.find(tool => tool.name === name)!.outputSchema!;
      expect(schema.type).toBe('object');
      expect(schema.additionalProperties).toBe(false);
      expect(schema.required).toEqual(expect.arrayContaining(['items', 'total', 'complete', 'hasMore']));
      expect(Object.isFrozen(schema)).toBe(true);
    }
  });
});

describe('search_documents in its fixed form', () => {
  it('gives hits with plain-text context, collection name, last update and the total from Outline', async () => {
    const fetchImpl = outline(method => {
      if (method === 'documents.search') {
        return {
          data: [
            { ranking: 1.4, context: 'Vores <b>rejsepolitik</b> gælder &amp; for alle', document: doc(1, '2026-12-10T09:30:00.000Z') },
            { ranking: 0.9, context: null, document: doc(2, '2026-11-20T12:00:00.000Z', { updatedBy: undefined }) },
          ],
          pagination: { offset: 0, limit: 2, nextPath: '/api/documents.search?offset=2', total: 7 },
        };
      }
      if (method === 'collections.list') return COLLECTIONS;
      return {};
    });
    const result = await gateway(fetchImpl).callTool('search_documents', { query: 'rejsepolitik', limit: 2 });
    fits('search_documents', result);
    expect(result.structuredContent).toEqual({
      query: 'rejsepolitik',
      collectionId: null,
      items: [
        {
          context: 'Vores rejsepolitik gælder & for alle',
          document: {
            id: 'd1',
            urlId: 'slug1',
            title: 'Dokument 1',
            url: '/doc/dokument-1-slug1',
            collectionId: 'c1',
            collectionName: 'Personalehåndbog',
            parentDocumentId: null,
            createdAt: '2026-10-01T08:00:00.000Z',
            updatedAt: '2026-12-10T09:30:00.000Z',
            publishedAt: '2026-10-01T08:00:00.000Z',
            archivedAt: null,
            createdBy: { id: 'u1', name: 'Mette Demo' },
            updatedBy: { id: 'u1', name: 'Mette Demo' },
          },
        },
        expect.objectContaining({ context: null, document: expect.objectContaining({ id: 'd2', updatedBy: null }) }),
      ],
      offset: 0,
      limit: 2,
      hasMore: true,
      total: 7,
      complete: true,
    });
    expect(JSON.stringify(result)).not.toMatch(/mette@example\.com|avatarUrl|ranking|collaboratorIds|Tekst der ikke vises|<b>/);
    expect(calls(fetchImpl).map(([method]) => method)).toEqual(['documents.search', 'collections.list']);
  });

  it('without a total from Outline: complete only when there is no further page', async () => {
    const page = (count: number, nextPath?: string) =>
      outline(method =>
        method === 'documents.search'
          ? { data: Array.from({ length: count }, (_, i) => ({ context: 'x', document: doc(i, '2026-12-01T00:00:00.000Z') })), pagination: nextPath ? { nextPath } : {} }
          : COLLECTIONS,
      );
    const more = await gateway(page(3, '/api/documents.search?offset=3')).callTool('search_documents', { query: 'ferie', limit: 3 });
    fits('search_documents', more);
    expect(more.structuredContent).toMatchObject({ hasMore: true, total: null, complete: false });
    const last = await gateway(page(2, '/api/documents.search?offset=5')).callTool('search_documents', { query: 'ferie', limit: 3, offset: 3 });
    fits('search_documents', last);
    expect(last.structuredContent).toMatchObject({ hasMore: false, total: 5, complete: true });
  });

  it('with no hits: no collection lookup, total 0', async () => {
    const fetchImpl = outline(method => (method === 'documents.search' ? { data: [], pagination: { total: 0 } } : COLLECTIONS));
    const result = await gateway(fetchImpl).callTool('search_documents', { query: 'findes ikke' });
    fits('search_documents', result);
    expect(result.structuredContent).toMatchObject({ items: [], total: 0, complete: true, hasMore: false });
    expect(calls(fetchImpl).map(([method]) => method)).toEqual(['documents.search']);
  });

  it('keeps the hits when the collection names cannot be read', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async url => {
      const method = new URL(String(url)).pathname.replace(/^\/api\//, '');
      if (method === 'collections.list') return new Response('{"ok":false}', { status: 403 });
      return jsonResponse({ data: [{ context: 'x', document: doc(1, '2026-12-01T00:00:00.000Z') }], pagination: { total: 1 } });
    });
    const result = await gateway(fetchImpl).callTool('search_documents', { query: 'x' });
    fits('search_documents', result);
    expect(result.structuredContent).toMatchObject({ total: 1, items: [{ document: { collectionId: 'c1', collectionName: null } }] });
  });
});

describe('list_documents in its fixed form', () => {
  // The invented documents are from 14.12.2026; "now" is the day after, so none is after the period.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T00:00:00.000Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lists one page with Outline’s total, newest first as Outline sorts', async () => {
    const fetchImpl = outline(method =>
      method === 'documents.list'
        ? { data: [doc(1, '2026-12-12T10:00:00.000Z'), doc(2, '2026-12-11T10:00:00.000Z')], pagination: { nextPath: '/api/documents.list?offset=2', total: 42 } }
        : COLLECTIONS,
    );
    const result = await gateway(fetchImpl).callTool('list_documents', { collectionId: 'c1', limit: 2 });
    fits('list_documents', result);
    expect(result.structuredContent).toMatchObject({
      collectionId: 'c1',
      parentDocumentId: null,
      period: null,
      offset: 0,
      limit: 2,
      hasMore: true,
      total: 42,
      complete: true,
      items: [{ id: 'd1', collectionName: 'Personalehåndbog' }, { id: 'd2' }],
    });
    expect(calls(fetchImpl)[0]).toEqual(['documents.list', { collectionId: 'c1', sort: 'updatedAt', direction: 'DESC', limit: 2, offset: 0 }]);
  });

  it('updatedSince counts the documents updated since then over pages, and stops at the first older one', async () => {
    // 130 documents updated from 14.12 back, one per hour; 100 per page.
    const all = Array.from({ length: 300 }, (_, i) => doc(i, new Date(Date.parse('2026-12-14T12:00:00.000Z') - i * 3_600_000).toISOString()));
    const fetchImpl = outline((method, body) => {
      if (method !== 'documents.list') return COLLECTIONS;
      const offset = Number(body.offset);
      return { data: all.slice(offset, offset + Number(body.limit)), pagination: { nextPath: `/api/documents.list?offset=${offset + 100}` } };
    });
    const result = await gateway(fetchImpl).callTool('list_documents', { collectionId: 'c1', updatedSince: '2026-12-09', limit: 5 });
    fits('list_documents', result);
    const data = result.structuredContent as { items: Array<{ id: string }>; total: number; period: { from: string; to: string } };
    // From 09.12 00:00 UTC to 14.12 12:00 UTC: 132 hours, so documents 0 to 132.
    expect(data).toMatchObject({ total: 133, complete: true, hasMore: true, offset: 0, limit: 5 });
    expect(data.items.map(item => item.id)).toEqual(['d0', 'd1', 'd2', 'd3', 'd4']);
    expect(data.period.from).toBe('2026-12-09T00:00:00.000Z');
    expect(Number.isFinite(Date.parse(data.period.to))).toBe(true);
    expect(calls(fetchImpl).map(([method, body]) => `${method}:${String(body.offset)}`)).toEqual([
      'documents.list:0',
      'documents.list:100',
      'collections.list:0',
    ]);
  });

  it('updatedSince with an offset and an ISO time with offset', async () => {
    const all = Array.from({ length: 4 }, (_, i) => doc(i, `2026-12-1${4 - i}T10:00:00.000Z`));
    const fetchImpl = outline(method => (method === 'documents.list' ? { data: all, pagination: {} } : COLLECTIONS));
    const result = await gateway(fetchImpl).callTool('list_documents', { updatedSince: '2026-12-12T00:00:00+01:00', offset: 2, limit: 2 });
    fits('list_documents', result);
    expect(result.structuredContent).toMatchObject({ total: 3, complete: true, hasMore: false, items: [{ id: 'd2' }], period: { from: '2026-12-11T23:00:00.000Z' } });
  });

  it('updatedSince is not complete when the page limit is reached first', async () => {
    const fetchImpl = outline((method, body) =>
      method === 'documents.list'
        ? {
            data: Array.from({ length: 100 }, (_, i) => doc(Number(body.offset) + i, '2026-12-14T10:00:00.000Z')),
            pagination: { nextPath: '/api/documents.list?offset=next' },
          }
        : COLLECTIONS,
    );
    const result = await gateway(fetchImpl).callTool('list_documents', { updatedSince: '2026-12-01' });
    fits('list_documents', result);
    expect(result.structuredContent).toMatchObject({ total: 1000, complete: false, hasMore: true });
    expect(calls(fetchImpl).filter(([method]) => method === 'documents.list')).toHaveLength(10);
  });

  it('updatedSince is complete at exactly 1,000 documents when Outline’s total says so, also past the last row', async () => {
    const answer = (method: string, body: Body) =>
      method === 'documents.list'
        ? {
            data: Array.from({ length: 100 }, (_, i) => doc(Number(body.offset) + i, '2026-12-14T10:00:00.000Z')),
            pagination: { nextPath: '/api/documents.list?offset=next', total: 1000 },
          }
        : COLLECTIONS;
    const first = await gateway(outline(answer)).callTool('list_documents', { updatedSince: '2026-12-01' });
    fits('list_documents', first);
    expect(first.structuredContent).toMatchObject({ total: 1000, complete: true, hasMore: true });
    const past = await gateway(outline(answer)).callTool('list_documents', { updatedSince: '2026-12-01', offset: 1000 });
    fits('list_documents', past);
    expect(past.structuredContent).toMatchObject({ total: 1000, complete: true, hasMore: false, items: [] });
  });

  it('updatedSince leaves out a document updated after the period it gives', async () => {
    const fetchImpl = outline(method =>
      method === 'documents.list'
        ? { data: [doc(9, '2099-01-01T00:00:00.000Z'), doc(1, '2026-12-13T10:00:00.000Z'), doc(2, '2026-11-01T10:00:00.000Z')], pagination: {} }
        : COLLECTIONS,
    );
    const result = await gateway(fetchImpl).callTool('list_documents', { updatedSince: '2026-12-01' });
    fits('list_documents', result);
    const data = result.structuredContent as { items: Array<{ id: string; updatedAt: string }>; total: number; period: { to: string } };
    expect(data.total).toBe(1);
    expect(data.items.map(item => item.id)).toEqual(['d1']);
    for (const item of data.items) expect(Date.parse(item.updatedAt)).toBeLessThanOrEqual(Date.parse(data.period.to));
  });

  it('updatedSince counts a document seen twice once, and is not complete when the pages moved', async () => {
    // 101 documents; between the two requests one more is updated, so the second page starts one document earlier.
    const all = Array.from({ length: 101 }, (_, i) => doc(i, new Date(Date.parse('2026-12-14T12:00:00.000Z') - i * 60_000).toISOString()));
    const fetchImpl = outline((method, body) => {
      if (method !== 'documents.list') return COLLECTIONS;
      const offset = Number(body.offset);
      const list = offset === 0 ? all : [doc(500, '2026-12-14T12:30:00.000Z'), ...all];
      return { data: list.slice(offset, offset + 100), pagination: { nextPath: '/api/documents.list?offset=next' } };
    });
    const result = await gateway(fetchImpl).callTool('list_documents', { updatedSince: '2026-12-01' });
    fits('list_documents', result);
    expect(result.structuredContent).toMatchObject({ total: 101, complete: false, hasMore: true });
  });

  it('accepts a real leap day', async () => {
    const fetchImpl = outline(method => (method === 'documents.list' ? { data: [], pagination: {} } : COLLECTIONS));
    const result = await gateway(fetchImpl).callTool('list_documents', { updatedSince: '2028-02-29' });
    fits('list_documents', result);
    expect(result.structuredContent).toMatchObject({ total: 0, complete: true, period: { from: '2028-02-29T00:00:00.000Z' } });
  });

  it('refuses an updatedSince that is not a date or a time with an offset, before calling Outline', async () => {
    const fetchImpl = outline(() => ({}));
    for (const updatedSince of [
      'i går',
      '2026-13-40',
      '2026-02-31',
      '2026-02-29',
      '2026-04-31',
      '2026-12-14T24:00:00Z',
      '2026-12-14T10:60:00Z',
      '2026-12-14T10:00:00+15:00',
      '2026-12-14T10:00:00',
      '14.12.2026',
    ]) {
      const result = await gateway(fetchImpl).callTool('list_documents', { updatedSince });
      expect(result.isError, updatedSince).toBe(true);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('plain context', () => {
  it('removes tags, decodes entities after that, and collapses white space', () => {
    expect(plainContext('<b>Rejse</b>politik:\n  &lt;b&gt; &#229; &#xE6; &nbsp;x')).toBe('Rejsepolitik: <b> å æ x');
    expect(plainContext('a <scr<b>ipt>x</b> b <<i>c')).toBe('a x b');
    // Linear: deep nesting and a long text are read once, and only up to the limit.
    expect(plainContext('<'.repeat(50_000) + 'x' + '>'.repeat(50_000))).toBe('');
    expect(plainContext('ab'.repeat(20_000))!.length).toBe(10_000);
    expect(plainContext(null)).toBeNull();
    expect(plainContext('&bogus; &#0;')).toBe('&bogus; &#0;');
  });
});
