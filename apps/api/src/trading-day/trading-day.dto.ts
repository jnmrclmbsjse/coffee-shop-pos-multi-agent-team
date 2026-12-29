import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Min,
  ValidateIf,
  registerDecorator,
  type ValidationArguments,
  type ValidationOptions,
} from 'class-validator';
import {
  CashMovementKind,
  CashMovementPurpose,
  DayType,
  type AmendCashMovementInput,
  type CreateCashMovementInput,
  type CloseBusinessDayInputWithScreen,
  type OpenBusinessDayInput,
  type ReopenBusinessDayInput,
} from '@coffee-shop/shared';
import { MoneyAtMost, StorableMoney } from '../request-fields';
import { isSwap } from './cash-movement-purpose';
import { reopenReasonProblem } from './reopen-reason';

const optionalTrimmedString = ({ value }: { value: unknown }): unknown => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
};

function IsExpenseOnlyCategory(
  validationOptions?: ValidationOptions,
): PropertyDecorator {
  return (object, propertyName) => {
    registerDecorator({
      name: 'isExpenseOnlyCategory',
      target: object.constructor,
      propertyName: propertyName.toString(),
      options: validationOptions,
      validator: {
        validate(value: unknown, args: ValidationArguments): boolean {
          if (value === undefined || value === null) return true;
          const input = args.object as { kind?: CashMovementKind };
          return input.kind === CashMovementKind.EXPENSE;
        },
      },
    });
  };
}

function IsReopenReason(): PropertyDecorator {
  return (object, propertyName) => {
    registerDecorator({
      name: 'isReopenReason',
      target: object.constructor,
      propertyName: propertyName.toString(),
      validator: {
        validate: (value: unknown) => reopenReasonProblem(value) === null,
        defaultMessage: (args) => reopenReasonProblem(args?.value) ?? '',
      },
    });
  };
}

export class OpenBusinessDayDto implements OpenBusinessDayInput {
  /** Left out, the day opens for today in the shop's time zone. */
  @ValidateIf((input: OpenBusinessDayDto) => input.businessDate !== undefined)
  @IsNotEmpty({ message: 'businessDate must not be empty' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'businessDate must be a date in YYYY-MM-DD format',
  })
  @IsDateString(
    { strict: true },
    { message: 'businessDate must be a valid date' },
  )
  businessDate?: string;

  @IsEnum(DayType, {
    message: 'dayType must be NORMAL or PEAK',
  })
  dayType!: DayType;

  @IsInt({ message: 'openingFloatCents must be an integer' })
  @Min(0, {
    message: 'openingFloatCents must be zero or greater',
  })
  @MoneyAtMost('The float')
  openingFloatCents!: OpenBusinessDayInput['openingFloatCents'];

  @IsUUID(undefined, {
    message: 'openedByStaffMemberId must be a valid UUID',
  })
  openedByStaffMemberId!: string;
}

export class CloseBusinessDayDto implements CloseBusinessDayInputWithScreen {
  @IsUUID(undefined, {
    message: 'clientGeneratedId must be a valid UUID',
  })
  clientGeneratedId!: string;

  @IsInt({ message: 'actualCashCents must be an integer' })
  @Min(0, { message: 'actualCashCents must be zero or greater' })
  @StorableMoney('The cash counted')
  actualCashCents!: CloseBusinessDayInputWithScreen['actualCashCents'];

  /**
   * The expected cash on the screen when the person confirmed. A till loaded
   * before this field existed sends none and closes without the check.
   */
  @IsOptional()
  @IsInt({ message: 'expectedCashCents must be an integer' })
  expectedCashCents?: CloseBusinessDayInputWithScreen['expectedCashCents'];

  /**
   * The date of the day on that screen, checked in the same way. A reopened day
   * does not close without it.
   */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'businessDate must be a date in YYYY-MM-DD format',
  })
  businessDate?: string | null;

  /** The `reopeningId` of the closing summary on that screen. */
  @IsOptional()
  @IsUUID(undefined, { message: 'reopeningId must be a valid UUID' })
  reopeningId?: string | null;

  @IsOptional()
  @Transform(optionalTrimmedString)
  @IsString()
  varianceReason?: string | null;

  @IsUUID(undefined, {
    message: 'closedByStaffMemberId must be a valid UUID',
  })
  closedByStaffMemberId!: string;
}

export class ReopenBusinessDayDto implements ReopenBusinessDayInput {
  @IsUUID(undefined, {
    message: 'clientGeneratedId must be a valid UUID',
  })
  clientGeneratedId!: string;

  @Transform(optionalTrimmedString)
  @IsReopenReason()
  reason!: string;
}

export class AmendCashMovementDto implements AmendCashMovementInput
{
  @IsUUID(undefined, {
    message: 'clientGeneratedId must be a valid UUID',
  })
  clientGeneratedId!: string;

  @IsEnum(CashMovementKind, {
    message: 'kind must be CASH_IN, CASH_OUT or EXPENSE',
  })
  kind!: CashMovementKind;

  @IsOptional()
  @IsEnum(CashMovementPurpose, {
    message: 'purpose must be ORDINARY, GCASH_SENT or GCASH_RECEIVED',
  })
  purpose?: CashMovementPurpose;

  @IsInt({ message: 'amountCents must be an integer' })
  @Min(1, { message: 'amountCents must be a positive integer' })
  @StorableMoney('The amount')
  amountCents!: CreateCashMovementInput['amountCents'];

  // A swap needs no words. Whether an expense needs them depends on its
  // category, so the service decides that.
  @ValidateIf(
    ({
      kind,
      purpose,
      expenseCategoryId,
      description,
    }: AmendCashMovementDto) =>
      (description !== null && description !== undefined) ||
      !(
        isSwap(purpose) ||
        (kind === CashMovementKind.EXPENSE && expenseCategoryId)
      ),
  )
  @Transform(optionalTrimmedString)
  @IsString({ message: 'description must be a string' })
  @IsNotEmpty({ message: 'description must not be blank' })
  description?: string | null;

  // Kept for a page from before the expense buttons. Without it, that page gets
  // "property category should not exist" and not the request to reload.
  @IsOptional()
  @Transform(optionalTrimmedString)
  @IsString({ message: 'category must be a string' })
  @IsExpenseOnlyCategory({
    message: 'category is only allowed for EXPENSE',
  })
  category?: string | null;

  @IsOptional()
  @IsUUID(undefined, {
    message: 'expenseCategoryId must be a valid UUID',
  })
  @IsExpenseOnlyCategory({
    message: 'expenseCategoryId is only allowed for EXPENSE',
  })
  expenseCategoryId?: string | null;

  @IsOptional()
  @IsUUID(undefined, {
    message: 'salaryStaffMemberId must be a valid UUID',
  })
  @IsExpenseOnlyCategory({
    message: 'salaryStaffMemberId is only allowed for EXPENSE',
  })
  salaryStaffMemberId?: string | null;

  @IsOptional()
  @IsUUID(undefined, {
    message: 'recordedByStaffMemberId must be a valid UUID',
  })
  recordedByStaffMemberId?: string | null;
}

export class CreateCashMovementDto
  extends AmendCashMovementDto
  implements CreateCashMovementInput
{
  @IsOptional()
  @IsDateString(
    { strict: true },
    { message: 'businessDate must be a valid date' },
  )
  businessDate?: string;
}
