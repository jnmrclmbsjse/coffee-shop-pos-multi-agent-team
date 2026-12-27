import { ConflictException } from '@nestjs/common';

/**
 * Saves a record at most once per client-generated id.
 *
 * The lookup runs again after a failed save because a request with the same id
 * can commit while this one is in flight. Whichever check or unique index then
 * refuses this request, the stored record is the right answer.
 */
export async function saveOnce<
  Stored extends { id: string },
  Found extends Stored,
>(
  clientGeneratedId: string | null | undefined,
  find: (clientGeneratedId: string) => Promise<Found | null>,
  isSameSave: (stored: Found) => boolean,
  save: () => Promise<Stored>,
): Promise<Stored> {
  if (clientGeneratedId == null) return save();

  const replay = async (): Promise<Stored | null> => {
    const stored = await find(clientGeneratedId);
    if (stored !== null && !isSameSave(stored)) {
      throw new ConflictException({
        message:
          'This entry was already saved, with different values. Check the saved entry before you record it again.',
        reason: 'ALREADY_SAVED_DIFFERENTLY',
        savedId: stored.id,
      });
    }
    return stored;
  };

  const earlier = await replay();
  if (earlier !== null) return earlier;
  try {
    return await save();
  } catch (error: unknown) {
    const concurrent = await replay();
    if (concurrent !== null) return concurrent;
    throw error;
  }
}
