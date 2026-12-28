import { applyDecorators } from '@nestjs/common';
import { IsInt, Max, MaxLength, Min, ValidateIf } from 'class-validator';

export const MAX_DATABASE_INTEGER = 2_147_483_647;
const MIN_DATABASE_INTEGER = -2_147_483_648;
/** A name in an index must stay short: the database refuses a very long one. */
export const MAX_NAME_LENGTH = 255;

/** May be left out, but not sent as null: the stored value needs one. */
export function OptionalNotNull(): PropertyDecorator {
  return ValidateIf((_object, value: unknown) => value !== undefined);
}

export function AtMost(maximum = MAX_DATABASE_INTEGER): PropertyDecorator {
  return Max(maximum, { message: `$property must not exceed ${maximum}` });
}

export function IsDatabaseInteger(): PropertyDecorator {
  return applyDecorators(
    IsInt(),
    Min(MIN_DATABASE_INTEGER, {
      message: `$property must not be less than ${MIN_DATABASE_INTEGER}`,
    }),
    AtMost(),
  );
}

export function ShortName(): PropertyDecorator {
  return MaxLength(MAX_NAME_LENGTH, {
    message: `$property must not exceed ${MAX_NAME_LENGTH} characters`,
  });
}
