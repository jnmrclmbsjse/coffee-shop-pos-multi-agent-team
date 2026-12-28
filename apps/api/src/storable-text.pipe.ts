import {
  BadRequestException,
  Injectable,
  type ArgumentMetadata,
  type PipeTransform,
} from '@nestjs/common';

/** A null character, or half of a character pair such as a cut-off emoji. */
const UNSTORABLE = /[\0\p{Surrogate}]/u;
// Far more than any request has. A deeper one would exhaust the call stack.
const MAX_LEVELS = 20;

function unstorableField(
  value: unknown,
  path: string,
  level = 0,
): string | null {
  if (typeof value === 'string') return UNSTORABLE.test(value) ? path : null;
  if (typeof value !== 'object' || value === null) return null;
  if (level === MAX_LEVELS)
    throw new BadRequestException(['The request has too many levels']);
  for (const [key, item] of Object.entries(value)) {
    const found = unstorableField(
      item,
      path ? `${path}.${key}` : key,
      level + 1,
    );
    if (found !== null) return found;
  }
  return null;
}

/** The database cannot keep this text, wherever in a request it stands. */
@Injectable()
export class StorableTextPipe implements PipeTransform {
  transform(value: unknown, { type, data }: ArgumentMetadata): unknown {
    if (type === 'custom') return value;
    const field = unstorableField(value, data ?? '');
    if (field === null) return value;
    throw new BadRequestException([
      `${field || 'The text'} contains a character that cannot be saved`,
    ]);
  }
}
