import { z } from 'zod/v4';

/**
 * The fixed answer forms (MCP outputSchema) of the gateway tools that have one: search_documents and list_documents.
 * The handlers build exactly these objects (src/outline/gateway-data.ts, documentRow and searchRow); every field is
 * always present, null where Outline gave no value. Times are Outline's ISO 8601 times (UTC, with Z).
 */

const time = z.string().nullable().describe('ISO 8601 time with offset, or null.');

const person = z.strictObject({ id: z.string().nullable(), name: z.string().nullable() }).nullable();

export const documentRowSchema = z.strictObject({
  id: z.string().nullable(),
  urlId: z.string().nullable(),
  title: z.string().nullable(),
  url: z.string().nullable().describe('Path of the document in Outline, such as /doc/<slug>.'),
  collectionId: z.string().nullable(),
  collectionName: z.string().nullable(),
  parentDocumentId: z.string().nullable(),
  createdAt: time,
  updatedAt: time,
  publishedAt: time,
  archivedAt: time,
  createdBy: person,
  updatedBy: person.describe('Who saved the latest version.'),
});

const pageFields = {
  offset: z.number().int().min(0),
  limit: z.number().int().min(1),
  hasMore: z.boolean().describe('True when there are more rows after this page.'),
  total: z
    .number()
    .int()
    .min(0)
    .nullable()
    .describe('Rows in the whole result, not only this page; null when Outline did not say.'),
  complete: z.boolean().describe('True when total covers the whole result; false when it is unknown or a lower bound.'),
};

export const searchDocumentsOutputShape = {
  query: z.string(),
  collectionId: z.string().nullable(),
  items: z
    .array(z.strictObject({ context: z.string().nullable().describe('Snippet around the hit, plain text.'), document: documentRowSchema }))
    .describe('Hits, most relevant first.'),
  ...pageFields,
};

export const listDocumentsOutputShape = {
  collectionId: z.string().nullable(),
  parentDocumentId: z.string().nullable(),
  period: z
    .strictObject({ from: z.string(), to: z.string() })
    .nullable()
    .describe('With updatedSince: the documents updated from `from` to `to` (ISO 8601). Otherwise null.'),
  items: z.array(documentRowSchema).describe('Documents, most recently updated first.'),
  ...pageFields,
};
