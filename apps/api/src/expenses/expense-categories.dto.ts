import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  NotContains,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import type {
  CreateExpenseCategoryInput,
  ExpenseReadyAmount,
  UpdateExpenseCategoryInput,
} from '@coffee-shop/shared';

const trimmed = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

const trimmedOrNull = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() || null : value;

class ExpenseReadyAmountDto implements ExpenseReadyAmount {
  @IsOptional()
  @Transform(trimmedOrNull)
  @IsString()
  @Length(1, 40)
  @NotContains('\0')
  label: string | null = null;

  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  amountCents!: ExpenseReadyAmount['amountCents'];
}

export class CreateExpenseCategoryDto implements CreateExpenseCategoryInput {
  @IsUUID()
  clientGeneratedId!: string;

  @Transform(trimmed)
  @IsString()
  @Length(1, 40)
  @NotContains('\0')
  name!: string;

  @IsArray()
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => ExpenseReadyAmountDto)
  readyAmounts!: ExpenseReadyAmountDto[];
}

/** Refuses null, which `IsOptional` would let through to the database. */
const IfSent = () => ValidateIf((_, value) => value !== undefined);

export class UpdateExpenseCategoryDto implements UpdateExpenseCategoryInput {
  @IfSent()
  @Transform(trimmed)
  @IsString()
  @Length(1, 40)
  @NotContains('\0')
  name?: string;

  @IfSent()
  @IsBoolean()
  isHidden?: boolean;

  @IfSent()
  @IsArray()
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => ExpenseReadyAmountDto)
  readyAmounts?: ExpenseReadyAmountDto[];
}

export class OrderExpenseCategoriesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  ids!: string[];
}
