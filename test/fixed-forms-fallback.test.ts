// An answer that does not fit the tool's declared form goes on as text only, behind a note, without
// structuredContent. Outline's data is mapped field by field, so here the mapping itself is made to break the form.
import { describe, expect, it, vi } from 'vitest';
import { createOutlineGateway, OUTPUT_NOT_IN_FORM_NOTE } from '../src/gateway.js';
import { inventedOutlineKey } from './invented-keys.js';

vi.mock('../src/outline/gateway-data.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/outline/gateway-data.js')>();
  return { ...actual, documentRow: () => ({ id: 42, title: 'Ikke i formen' }) };
});

describe('an answer outside the fixed form', () => {
  it('is passed on as text only, marked as an error for the protocol, with the note first', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ data: [{ id: 'd1', title: 'Plan', updatedAt: '2026-12-12T10:00:00.000Z' }], pagination: { total: 1 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const gateway = createOutlineGateway({
      apiToken: inventedOutlineKey(12),
      baseUrl: 'https://demo-firma.getoutline.com',
      fetchImpl,
      resolveHost: async () => ['93.184.216.34'], // hygiene:allow
    });
    const result = await gateway.callTool('list_documents', {});
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(result.content[0]).toEqual({ type: 'text', text: OUTPUT_NOT_IN_FORM_NOTE });
    expect(result.content[1]!.text).toContain('Ikke i formen');

    // A tool without a form is unaffected.
    const collections = await gateway.callTool('list_collections', {});
    expect(collections.structuredContent).toBeDefined();
  });
});
