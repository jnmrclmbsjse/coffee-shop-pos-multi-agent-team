import { createHash } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { saveOnce } from '../inventory/stock-save-replay';

export type ClientOperation =
  | 'compensation.adjustment.create'
  | 'compensation.entry.create'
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
    { id: string; operation: string; contentHash: string }
  >(
    id,
    async (requestId) => {
      const earlier = await client.clientRequest.findUnique({
        where: { id: requestId },
      });
      return earlier && { ...earlier, id: earlier.recordId };
    },
    (earlier) =>
      earlier.operation === operation && earlier.contentHash === contentHash,
    async () => ({ id, saved: { value: await save(remember) } }),
  );
  return outcome.saved ? outcome.saved.value : load(outcome.id);
}

export function savedEntryRemoved(): ConflictException {
  return new ConflictException({
    message:
      'This entry was already saved, and it was removed or changed since. Check the list before you record it again.',
    reason: 'SAVED_ENTRY_REMOVED',
  });
}
