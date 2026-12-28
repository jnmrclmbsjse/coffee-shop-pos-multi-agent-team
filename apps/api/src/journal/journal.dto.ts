import {
  JournalSuggestionKind,
  type BulkCreateJournalDepositsInput,
  type CreateJournalDepositInput,
  type CreateJournalLedgerInput,
  type CreateJournalWithdrawalInput,
  type JournalDepositRowInput,
  type UpdateJournalDepositInput,
  type UpdateJournalLedgerInput,
  type UpdateJournalSuggestionInput,
  type UpdateJournalSuggestionRateInput,
  type UpdateJournalWithdrawalInput,
} from '@coffee-shop/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsDateString,
  IsDefined,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { OptionalRequestId } from '../client-requests/request-id.decorator';
import { OptionalNotNull, ShortName } from '../request-fields';

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DATABASE_INTEGER = 2_147_483_647;
const MIN_DATABASE_INTEGER = -2_147_483_648;
const MAX_BASIS_POINTS = 10_000;
const MAX_BULK_DEPOSITS = 1_000;
const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

function DateField(field: string): PropertyDecorator {
  const decorators = [
    IsDefined({ message: `${field} is required` }),
    Matches(ISO_DATE_PATTERN, {
      message: `${field} must be a date in YYYY-MM-DD format`,
    }),
    IsDateString(
      { strict: true },
      { message: `${field} must be a valid date` },
    ),
  ];

  return (target, propertyKey) => {
    for (const decorator of decorators) {
      decorator(target, propertyKey);
    }
  };
}

abstract class JournalNoteDto {
  @Transform(trimString)
  @IsOptional()
  @IsString({ message: 'note must be text or null' })
  note?: string | null;
}

export class CreateJournalLedgerDto implements CreateJournalLedgerInput {
  @Transform(trimString)
  @IsDefined({ message: 'name is required' })
  @IsString({ message: 'name must be text' })
  @IsNotEmpty({ message: 'name must not be empty' })
  @ShortName()
  name!: string;

  @DateField('startDate')
  startDate!: string;

  @IsOptional()
  @IsInt({
    message: 'startingBalanceCents must be an integer number of cents',
  })
  @Min(MIN_DATABASE_INTEGER, {
    message: `startingBalanceCents must not be less than ${MIN_DATABASE_INTEGER}`,
  })
  @Max(MAX_DATABASE_INTEGER, {
    message: `startingBalanceCents must not exceed ${MAX_DATABASE_INTEGER}`,
  })
  startingBalanceCents?: CreateJournalLedgerInput['startingBalanceCents'];
}

export class UpdateJournalLedgerDto implements UpdateJournalLedgerInput {
  @DateField('startDate')
  startDate!: string;

  @IsDefined({ message: 'startingBalanceCents is required' })
  @IsInt({
    message: 'startingBalanceCents must be an integer number of cents',
  })
  @Min(MIN_DATABASE_INTEGER, {
    message: `startingBalanceCents must not be less than ${MIN_DATABASE_INTEGER}`,
  })
  @Max(MAX_DATABASE_INTEGER, {
    message: `startingBalanceCents must not exceed ${MAX_DATABASE_INTEGER}`,
  })
  startingBalanceCents!: UpdateJournalLedgerInput['startingBalanceCents'];
}

export class UpdateJournalSuggestionDto
  implements UpdateJournalSuggestionInput
{
  @IsIn([JournalSuggestionKind.NONE, JournalSuggestionKind.ONLINE_SALES], {
    message: 'suggestionKind must be NONE or ONLINE_SALES',
  })
  suggestionKind!: UpdateJournalSuggestionInput['suggestionKind'];
}

export class JournalDepositRowDto
  extends JournalNoteDto
  implements JournalDepositRowInput
{
  @DateField('businessDate')
  businessDate!: string;

  @IsDefined({ message: 'amountCents is required' })
  @IsInt({ message: 'amountCents must be an integer number of cents' })
  @Min(0, { message: 'amountCents must not be negative' })
  @Max(MAX_DATABASE_INTEGER, {
    message: `amountCents must not exceed ${MAX_DATABASE_INTEGER}`,
  })
  amountCents!: JournalDepositRowInput['amountCents'];
}

export class CreateJournalDepositDto
  extends JournalDepositRowDto
  implements CreateJournalDepositInput
{
  @OptionalRequestId()
  clientGeneratedId?: string;
}

export class UpdateJournalDepositDto
  extends JournalNoteDto
  implements UpdateJournalDepositInput
{
  @DateField('businessDate')
  businessDate!: string;

  @IsDefined({ message: 'amountCents is required' })
  @IsInt({ message: 'amountCents must be an integer number of cents' })
  @Min(0, { message: 'amountCents must not be negative' })
  @Max(MAX_DATABASE_INTEGER, {
    message: `amountCents must not exceed ${MAX_DATABASE_INTEGER}`,
  })
  amountCents!: UpdateJournalDepositInput['amountCents'];
}

export class CreateJournalWithdrawalDto
  extends JournalNoteDto
  implements CreateJournalWithdrawalInput
{
  @OptionalRequestId()
  clientGeneratedId?: string;

  @DateField('withdrawnOn')
  withdrawnOn!: string;

  @IsDefined({ message: 'amountCents is required' })
  @IsInt({ message: 'amountCents must be an integer number of cents' })
  @Min(1, { message: 'amountCents must be at least 1' })
  @Max(MAX_DATABASE_INTEGER, {
    message: `amountCents must not exceed ${MAX_DATABASE_INTEGER}`,
  })
  amountCents!: CreateJournalWithdrawalInput['amountCents'];
}

export class UpdateJournalWithdrawalDto
  extends JournalNoteDto
  implements UpdateJournalWithdrawalInput
{
  @DateField('withdrawnOn')
  withdrawnOn!: string;

  @IsDefined({ message: 'amountCents is required' })
  @IsInt({ message: 'amountCents must be an integer number of cents' })
  @Min(1, { message: 'amountCents must be at least 1' })
  @Max(MAX_DATABASE_INTEGER, {
    message: `amountCents must not exceed ${MAX_DATABASE_INTEGER}`,
  })
  amountCents!: UpdateJournalWithdrawalInput['amountCents'];
}

export class UpdateJournalSuggestionRateDto
  implements UpdateJournalSuggestionRateInput
{
  @OptionalNotNull()
  @IsInt({
    message: 'rentPercentBasisPoints must be an integer number of basis points',
  })
  @Min(0, { message: 'rentPercentBasisPoints must not be negative' })
  @Max(MAX_BASIS_POINTS, {
    message: `rentPercentBasisPoints must not exceed ${MAX_BASIS_POINTS}`,
  })
  rentPercentBasisPoints?: number;

  @OptionalNotNull()
  @IsInt({ message: 'chairAmountCents must be an integer number of cents' })
  @Min(0, { message: 'chairAmountCents must not be negative' })
  @Max(MAX_DATABASE_INTEGER, {
    message: `chairAmountCents must not exceed ${MAX_DATABASE_INTEGER}`,
  })
  chairAmountCents?: UpdateJournalSuggestionRateInput['chairAmountCents'];

  @OptionalNotNull()
  @IsInt({ message: 'chairThresholdCents must be an integer number of cents' })
  @Min(0, { message: 'chairThresholdCents must not be negative' })
  @Max(MAX_DATABASE_INTEGER, {
    message: `chairThresholdCents must not exceed ${MAX_DATABASE_INTEGER}`,
  })
  chairThresholdCents?: UpdateJournalSuggestionRateInput['chairThresholdCents'];
}

export class BulkCreateJournalDepositsDto
  implements BulkCreateJournalDepositsInput
{
  @OptionalRequestId()
  clientGeneratedId?: string;

  @IsDefined({ message: 'deposits is required' })
  @IsArray({ message: 'deposits must be a list of deposits' })
  @ArrayNotEmpty({ message: 'deposits must not be empty' })
  @ArrayMaxSize(MAX_BULK_DEPOSITS, {
    message: `deposits must not exceed ${MAX_BULK_DEPOSITS} days`,
  })
  @ValidateNested({ each: true })
  @Type(() => JournalDepositRowDto)
  deposits!: JournalDepositRowDto[];
}
