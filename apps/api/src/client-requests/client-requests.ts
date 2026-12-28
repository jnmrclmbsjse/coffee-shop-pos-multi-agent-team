import { createHash } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { saveOnce } from '../inventory/stock-save-replay';

export type ClientOperation =
  | 'compensation.adjustment.create'
  | 'compensation.entry.create'
  | 'drawer-salary.confirm'
  | 'expense-category.create'
  | 'journal.deposit.create'
  | 'journal.deposits.bulk-create'
  | 'journal.withdrawal.create'
  | 'order.create'
  | 'order.line.add'
  | 'order.line.decrement'
  | 'order.line.increment';

type Content = Record<string, Prisma.InputJsonValue | null>;

/**
 * Writes the request ID and must run in the transaction of the save itself.
 * Returns no operations when the client sent no ID.
 */
export type RememberRequest = (
  transaction: Pick<Prisma.TransactionClient, 'clientRequest'>,
  recordId: string,
) => Prisma.PrismaPromise<unknown>[];

/**
 * Saves at most once per request ID, like `saveOnce`, for records that a later
 * change can merge, edit or delete. Comparing with the stored record would then
 * refuse an honest retry, so the request itself is remembered.
 *
 * `load` answers a repeat with the record as it is now.
 */
export async function saveRequestOnce<T>(
  client: Pick<Prisma.TransactionClient, 'clientRequest'>,
  request: {
    id: string | null | undefined;
    operation: ClientOperation;
    content: Content;
  },
  load: (recordId: string) => Promise<T>,
  save: (remember: RememberRequest) => Promise<T>,
): Promise<T> {
  const { id, operation } = request;
  if (id == null) return save(() => []);

  const contentHash = createHash('sha256')
    .update(JSON.stringify(request.content))
    .digest('hex');
  const remember: RememberRequest = (transaction, recordId) => [
    transaction.clientRequest.create({
      data: { id, operation, contentHash, recordId },
    }),
  ];

  const outcome = await saveOnce<
    { id: string; saved?: { value: T } },
    { id: string; contentHash: string }
  >(
    id,
    async (requestId) => {
      const earlier = await client.clientRequest.findUnique({
        where: { id: requestId },
      });
      if (earlier === null) return null;
      if (earlier.operation !== operation) throw usedByAnotherKindOfSave();
      return { ...earlier, id: earlier.recordId };
    },
    (earlier) => earlier.contentHash === contentHash,
    async () => ({ id, saved: { value: await save(remember) } }),
  );
  return outcome.saved ? outcome.saved.value : load(outcome.id);
}

/**
 * Has no `savedId`: the record is of another kind, so the page that asks could
 * not find it in its own list.
 */
function usedByAnotherKindOfSave(): ConflictException {
  return new ConflictException({
    message:
      'This entry was not saved, because its ID was already used for another kind of entry. Record it again.',
    reason: 'ALREADY_SAVED_DIFFERENTLY',
  });
}

/**
 * The ID of one record in a request that makes several. The same request
 * always gives the same IDs (UUID version 5), so a repeat finds exactly the
 * records that the request made.
 */
export function recordIdInRequest(requestId: string, name: string): string {
  const bytes = createHash('sha1')
    .update(Buffer.from(requestId.replaceAll('-', ''), 'hex'))
    .update(name)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return bytes
    .toString('hex')
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

export function savedEntryRemoved(): ConflictException {
  return new ConflictException({
    message:
      'This entry was already saved, and it was removed or changed since. Check the list before you record it again.',
    reason: 'SAVED_ENTRY_REMOVED',
  });
}
