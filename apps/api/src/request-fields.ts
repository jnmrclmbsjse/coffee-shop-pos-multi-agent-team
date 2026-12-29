import { applyDecorators, BadRequestException } from '@nestjs/common';
import {
  atMostMoney,
  largeAmountProblem,
  MAX_AMOUNT_CENTS,
  MAX_DATABASE_INTEGER,
  MAX_NAME_LENGTH,
} from '@coffee-shop/shared';
import { IsInt, Max, MaxLength, Min, ValidateIf } from 'class-validator';

const MIN_DATABASE_INTEGER = -2_147_483_648;

/** May be left out, but not sent as null: the stored value needs one. */
export function OptionalNotNull(): PropertyDecorator {
  return ValidateIf((_object, value: unknown) => value !== undefined);
}

export function AtMost(maximum = MAX_DATABASE_INTEGER): PropertyDecorator {
  return Max(maximum, { message: `$property must not exceed ${maximum}` });
}

/** Says the limit with the name that people know, such as "The float". */
export function MoneyAtMost(what: string): PropertyDecorator {
  return Max(MAX_AMOUNT_CENTS, { message: atMostMoney(what) });
}

/**
 * For a save with a request ID. A repeat must get its stored answer first, also
 * over the limit of `MoneyAtMost`, so the service checks that limit.
 */
export function StorableMoney(what: string): PropertyDecorator {
  return Max(MAX_DATABASE_INTEGER, { message: atMostMoney(what) });
}

export function requireMoneyAtMost(
  what: string,
  amountCents: number,
  replacedCents = 0,
): void {
  const message = largeAmountProblem(what, amountCents, replacedCents);
  if (message !== null) {
    throw new BadRequestException({ message, reason: 'AMOUNT_TOO_LARGE' });
  }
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
