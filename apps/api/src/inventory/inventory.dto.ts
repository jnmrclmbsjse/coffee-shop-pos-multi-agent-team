import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateBy,
  ValidateIf,
  ValidateNested,
  IsIn,
  type ValidationArguments,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  CountMethod,
  largestMovementAmount,
  MovementType,
  StockBaseUnit,
  StockGapReason,
  StockLevel,
} from '@coffee-shop/shared';
import type {
  CreateStockMovementInput,
  ExpectedAmountsInput,
  StockItemSizes,
  StockMovementHistoryQuery,
  SubmitStockCountInput,
  SubmitStockCountLineInput,
} from '@coffee-shop/shared';

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

const optionalTrimmedString = ({ value }: { value: unknown }): unknown => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
};

const queryBoolean = ({ value }: { value: unknown }): unknown => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
};

export class CreateStockCategoryDto {
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'name must not be blank' })
  name!: string;

  @IsInt()
  sortWeight!: number;

  @IsBoolean()
  active!: boolean;
}

export class UpdateStockCategoryDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'name must not be blank' })
  name?: string;

  @IsOptional()
  @IsInt()
  sortWeight?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class ReorderStockCategoryItemDto {
  @IsUUID()
  id!: string;

  @IsInt()
  sortWeight!: number;
}

export class ReorderStockCategoriesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ReorderStockCategoryItemDto)
  items!: ReorderStockCategoryItemDto[];
}

const isSent = (_: object, value: unknown): boolean => value !== undefined;

// The ranges and combinations are in itemSizeProblems, for the API and the form.
class ItemSizesDto implements Partial<StockItemSizes> {
  @IsOptional()
  @IsEnum(StockBaseUnit, { message: 'Choose pieces, ml or g.' })
  baseUnit?: StockBaseUnit | null;

  @IsOptional()
  @IsInt({ message: 'The size of a full one must be a whole number.' })
  fullSize?: number | null;

  @IsOptional()
  @Transform(optionalTrimmedString)
  @IsString()
  packName?: string | null;

  @IsOptional()
  @IsInt({ message: 'The size of a pack must be a whole number.' })
  packSize?: number | null;

  @ValidateIf(isSent)
  @IsBoolean()
  storageByPack?: boolean;

  @ValidateIf(isSent)
  @IsBoolean()
  openOneMeasured?: boolean;

  @IsOptional()
  @IsInt({ message: 'The limit to buy more must be a whole number.' })
  buyWhenStorageBelow?: number | null;
}

export class CreateInventoryItemDto extends ItemSizesDto {
  @IsUUID()
  categoryId!: string;

  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'name must not be blank' })
  name!: string;

  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'unit must not be blank' })
  unit = 'pcs';

  @IsOptional()
  @Transform(optionalTrimmedString)
  @IsString()
  size?: string | null;

  @IsEnum(CountMethod)
  countMethod: CountMethod = CountMethod.QUANTITY;

  @IsBoolean()
  critical = false;

  @IsBoolean()
  reconciled = false;

  @IsBoolean()
  active = true;
}

export class UpdateInventoryItemDto extends ItemSizesDto {
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'name must not be blank' })
  name?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'unit must not be blank' })
  unit?: string;

  @IsOptional()
  @Transform(optionalTrimmedString)
  @IsString()
  size?: string | null;

  @IsOptional()
  @IsEnum(CountMethod)
  countMethod?: CountMethod;

  @IsOptional()
  @IsBoolean()
  critical?: boolean;

  @IsOptional()
  @IsBoolean()
  reconciled?: boolean;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class InventoryItemListQueryDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  search?: string;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsEnum(CountMethod)
  countMethod?: CountMethod;

  @IsOptional()
  @Transform(queryBoolean)
  @IsBoolean()
  reconciled?: boolean;

  @IsOptional()
  @Transform(queryBoolean)
  @IsBoolean()
  critical?: boolean;

  @IsOptional()
  @Transform(queryBoolean)
  @IsBoolean()
  active?: boolean;
}

export class UpsertParLevelDto {
  @IsOptional()
  @IsInt()
  @Min(0, { message: 'parQty must be zero or greater' })
  parQty?: number;

  @IsOptional()
  @IsEnum(StockLevel)
  parLevel?: StockLevel;

  @IsOptional()
  @IsInt()
  @Min(0, { message: 'lowThreshold must be zero or greater' })
  lowThreshold?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0, { message: 'urgentThreshold must be zero or greater' })
  urgentThreshold?: number | null;
}

/** Far above any real count, so it is a typing mistake. */
const COUNT_TOO_LARGE =
  'This number is too large. The most for one item is 1,000,000.';

export class SubmitStockCountLineDto
  implements SubmitStockCountLineInput
{
  @IsUUID()
  inventoryItemId!: string;

  @IsOptional()
  @IsInt()
  @Min(0, { message: 'quantity must be zero or greater' })
  @Max(1_000_000, { message: COUNT_TOO_LARGE })
  quantity?: number;

  @IsOptional()
  @IsEnum(StockLevel)
  level?: StockLevel;

  @IsOptional()
  @IsEnum(StockLevel)
  openLevel?: StockLevel | null;

  // Quarters of a unit, as a whole number: 5 is one and a quarter.
  @IsOptional()
  @IsInt({ message: 'storageQuarters must be a whole number of quarters' })
  @Min(0, { message: 'storageQuarters must be zero or greater' })
  @Max(4_000_000, { message: COUNT_TOO_LARGE })
  storageQuarters?: number | null;

  @IsOptional()
  @IsBoolean()
  storageByPack?: boolean;

  // Same trim-to-null and cap as the session note, so a whitespace-only item
  // note is stored as absent rather than as a blank note.
  @IsOptional()
  @Transform(optionalTrimmedString)
  @IsString()
  @MaxLength(500, { message: 'item notes must not exceed 500 characters' })
  notes?: string | null;

  @IsOptional()
  @IsEnum(StockGapReason)
  gapReason?: StockGapReason | null;

  @IsOptional()
  @Transform(optionalTrimmedString)
  @IsString()
  @MaxLength(500, { message: 'gapReasonNotes must not exceed 500 characters' })
  gapReasonNotes?: string | null;
}

export class ExpectedAmountsLineDto {
  @IsUUID()
  inventoryItemId!: string;

  @IsInt()
  @Min(0, { message: 'quantity must be zero or greater' })
  @Max(1_000_000, { message: 'quantity is too large' })
  quantity!: number;

  @IsInt({ message: 'storageQuarters must be a whole number of quarters' })
  @Min(0, { message: 'storageQuarters must be zero or greater' })
  @Max(4_000_000, { message: 'storageQuarters is too large' })
  storageQuarters!: number;
}

export class ExpectedAmountsDto implements ExpectedAmountsInput {
  @IsOptional()
  @IsDateString({ strict: true }, { message: 'businessDate must be a valid date' })
  businessDate?: string;

  @IsIn(['open', 'close'])
  phase!: 'open' | 'close';

  @IsOptional()
  @IsUUID()
  reopeningId?: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'at least one line is required' })
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ExpectedAmountsLineDto)
  lines!: ExpectedAmountsLineDto[];
}

export class SubmitStockCountDto implements SubmitStockCountInput {
  @IsOptional()
  @IsUUID()
  clientGeneratedId?: string;

  /** Left out by an older page, which then counts for the open day. */
  @IsOptional()
  @IsDateString({ strict: true }, { message: 'businessDate must be a valid date' })
  businessDate?: string;

  @IsIn(['open', 'close'])
  phase!: 'open' | 'close';

  @IsUUID()
  submittedByStaffMemberId!: string;

  @IsOptional()
  @IsUUID()
  shiftLeadStaffMemberId?: string | null;

  @IsOptional()
  @IsUUID()
  correctsStockCountId?: string | null;

  @IsOptional()
  @IsUUID()
  reopeningId?: string;

  // Trimmed to null first, so a whitespace-only note is stored as absent rather
  // than as a blank note. Applies to both phases — opening and closing counts
  // are the same record shape, distinguished only by `phase`.
  @IsOptional()
  @Transform(optionalTrimmedString)
  @IsString()
  @MaxLength(500, { message: 'notes must not exceed 500 characters' })
  notes?: string | null;

  @IsArray()
  @ArrayMinSize(1, { message: 'at least one count line is required' })
  @ValidateNested({ each: true })
  @Type(() => SubmitStockCountLineDto)
  lines!: SubmitStockCountLineDto[];
}

const largestAmount = (entry: ValidationArguments | undefined) =>
  largestMovementAmount((entry!.object as CreateStockMovementDto).baseUnit);

export class CreateStockMovementDto
  implements CreateStockMovementInput
{
  @IsOptional()
  @IsUUID()
  clientGeneratedId?: string;

  @IsUUID()
  inventoryItemId!: string;

  @IsEnum(MovementType)
  type!: MovementType;

  @IsInt()
  @Min(0, { message: 'quantity must be zero or greater' })
  @ValidateBy({
    name: 'maxMovementAmount',
    validator: {
      validate: (value: unknown, entry) => Number(value) <= largestAmount(entry),
      defaultMessage: (entry) =>
        `This amount is too large. The most for one entry is ${largestAmount(entry).toLocaleString('en-PH')}.`,
    },
  })
  quantity!: number;

  @IsOptional()
  @IsEnum(StockBaseUnit)
  baseUnit?: StockBaseUnit | null;

  @IsOptional()
  @IsUUID()
  recordedByStaffMemberId?: string | null;

  @IsOptional()
  @Transform(optionalTrimmedString)
  @IsString()
  reason?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID(undefined, { each: true })
  seenDeliveryIds?: string[];

  @IsOptional()
  @IsDateString({ strict: true }, { message: 'businessDate must be a valid date' })
  businessDate?: string;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export class StockGapsQueryDto {
  @Matches(ISO_DATE, {
    message: 'businessDate must be a date in YYYY-MM-DD format',
  })
  @IsDateString({ strict: true }, { message: 'businessDate must be a valid date' })
  businessDate!: string;
}

export class StockMovementHistoryQueryDto
  implements StockMovementHistoryQuery
{
  @IsOptional()
  @Matches(ISO_DATE, { message: 'from must be a date in YYYY-MM-DD format' })
  @IsDateString({ strict: true }, { message: 'from must be a valid date' })
  from?: string;

  @IsOptional()
  @Matches(ISO_DATE, { message: 'to must be a date in YYYY-MM-DD format' })
  @IsDateString({ strict: true }, { message: 'to must be a valid date' })
  to?: string;

  @IsOptional()
  @IsUUID()
  inventoryItemId?: string;

  @IsOptional()
  @IsEnum(MovementType)
  type?: MovementType;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;
}
