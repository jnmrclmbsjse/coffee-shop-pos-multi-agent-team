import { ValidateIf } from 'class-validator';

/** May be left out, but not sent as null: the stored value needs one. */
export function OptionalNotNull(): PropertyDecorator {
  return ValidateIf((_object, value: unknown) => value !== undefined);
}
