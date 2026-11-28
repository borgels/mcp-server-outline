import { OutlineHttpError } from '../errors.js';
import type { OutlineClient } from './client.js';
import { dataOf, documentSummary } from './gateway-data.js';

/**
 * Archiving and deleting in the embedded gateway. Each reads the document
 * first; a field that is left out is not a no, so it refuses and nothing is
 * sent.
 *
 * Archiving a published document hides it from the collection and search but
 * keeps it and its history, and Outline can restore it: an ordinary change.
 * Deleting is only for a draft that was never published and has no history:
 * no comments, no child documents and no more than one editor. It goes to
 * Outline's trash (documents.delete without permanent). Comments get no
 * delete: a comment is part of a document's history.
 */

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The delete may or may not have been made; our own fixed note. */
export const DELETE_OUTCOME_UNKNOWN =
  'Outline did not confirm the delete: the draft could still be read outside the trash afterwards, or the read failed. Look it up before trying again.';

function refused(reason: string, what = 'deleted'): Error {
  return new Error(`Refused: ${reason} Nothing was ${what}.`);
}

/** The document asked for (by id or url slug), read in full; otherwise a refusal. */
async function readDocument(client: OutlineClient, id: string, what: string): Promise<Json> {
  const doc = dataOf(await client.call('documents.info', { id }));
  // The document asked for: by its id, its urlId, or a url slug ending in "-<urlId>".
  const same =
    isObject(doc) &&
    typeof doc.id === 'string' &&
    (doc.id === id || (typeof doc.urlId === 'string' && doc.urlId !== '' && (doc.urlId === id || id.endsWith(`-${doc.urlId}`))));
  if (!same) throw refused('Outline did not give the document asked for.', what);
  return doc;
}

/** Archive a published document that is not archived or deleted. The answer must show it archived. */
export async function archiveDocument(client: OutlineClient, input: { id: string }): Promise<unknown> {
  const doc = await readDocument(client, input.id, 'archived');
  if (typeof doc.publishedAt !== 'string') {
    throw refused('only a published document is archived here; a draft is not, or Outline did not say.', 'archived');
  }
  if (doc.archivedAt !== null || doc.deletedAt !== null) {
    throw refused('the document is already archived or deleted, or Outline did not say.', 'archived');
  }
  const archived = dataOf(await client.call('documents.archive', { id: doc.id }));
  if (!isObject(archived) || archived.id !== doc.id || typeof archived.archivedAt !== 'string') {
    throw new Error('Outline did not answer that the document is archived. Look it up before trying again.');
  }
  return { archived: true, document: documentSummary(archived) };
}

/**
 * Delete a draft without history. Refuses, sending nothing, a document that
 * is published (publishedAt not given as null), archived or deleted
 * (archivedAt or deletedAt not given as null), edited by more than one person
 * (collaboratorIds not given, or more than one), with a child document of any
 * status (documents.list with parentDocumentId and every statusFilter), or
 * with a comment (comments.list). Reads it again after the delete.
 */
export async function deleteDraft(client: OutlineClient, input: { id: string }): Promise<unknown> {
  const doc = await readDocument(client, input.id, 'deleted');
  const id = doc.id as string;
  if (doc.publishedAt !== null) {
    throw refused('only a draft that was never published is deleted here; archive a published document instead.');
  }
  if (doc.archivedAt !== null || doc.deletedAt !== null) {
    throw refused('the document is archived or deleted already, or Outline did not say.');
  }
  if (!Array.isArray(doc.collaboratorIds) || doc.collaboratorIds.length > 1) {
    throw refused('more than one person has edited the draft, or Outline did not say; their work is history.');
  }
  const children = dataOf(
    await client.call('documents.list', { parentDocumentId: id, statusFilter: ['published', 'draft', 'archived'], limit: 1 }),
  );
  if (!Array.isArray(children) || children.length > 0) {
    throw refused('the draft has child documents, or Outline did not list them.');
  }
  const comments = dataOf(await client.call('comments.list', { documentId: id, limit: 1 }));
  if (!Array.isArray(comments) || comments.length > 0) {
    throw refused('the draft has comments, or Outline did not list them; comments are history.');
  }
  await client.call('documents.delete', { id });
  let gone = false;
  try {
    const after = dataOf(await client.call('documents.info', { id }));
    gone = isObject(after) && typeof after.deletedAt === 'string';
  } catch (error) {
    gone = error instanceof OutlineHttpError && error.status === 404;
  }
  return gone ? { deleted: true, trash: true, id } : { deleted: 'unknown', id, note: DELETE_OUTCOME_UNKNOWN };
}
