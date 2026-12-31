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
  ValidateNested,
  IsIn,
  type ValidationArguments,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  atMostPieces,
  CountMethod,
  largestMovementAmount,
  MAX_STOCK_COUNT,
  MovementType,
  StockBaseUnit,
  StockGapReason,
  StockLevel,
  STORAGE_QUARTERS_PER_UNIT,
  SuggestionResponse,
} from '@coffee-shop/shared';
import type {
  CreateStockMovementInput,
  ExpectedAmountsInput,
  StockItemSizes,
  StockMovementHistoryQuery,
  SubmitStockCountInput,
  SubmitStockCountLineInput,
} from '@coffee-shop/shared';
import {
  IsDatabaseInteger,
  OptionalNotNull,
  ShortName,
} from '../request-fields';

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
  @ShortName()
  name!: string;

  @IsDatabaseInteger()
  sortWeight!: number;

  @IsBoolean()
  active!: boolean;
}

export class UpdateStockCategoryDto {
  @OptionalNotNull()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'name must not be blank' })
  @ShortName()
  name?: string;

  @OptionalNotNull()
  @IsDatabaseInteger()
  sortWeight?: number;

  @OptionalNotNull()
  @IsBoolean()
  active?: boolean;
}

export class ReorderStockCategoryItemDto {
  @IsUUID()
  id!: string;

  @IsDatabaseInteger()
  sortWeight!: number;
}

export class ReorderStockCategoriesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ReorderStockCategoryItemDto)
  items!: ReorderStockCategoryItemDto[];
}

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

  @OptionalNotNull()
  @IsBoolean()
  storageByPack?: boolean;

  @OptionalNotNull()
  @IsBoolean()
  openOneMeasured?: boolean;

  @IsOptional()
  @IsInt({ message: 'The limit to buy more must be a whole number.' })
  buyWhenStorageBelow?: number | null;

  @IsOptional()
  @IsInt({ message: 'The shot amount must be a whole number of parts.' })
  shotParts?: number | null;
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

  @IsBoolean()
  suggestAtClosing = true;
}

export class UpdateInventoryItemDto extends ItemSizesDto {
  @OptionalNotNull()
  @IsUUID()
  categoryId?: string;

  @OptionalNotNull()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'name must not be blank' })
  name?: string;

  @OptionalNotNull()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'unit must not be blank' })
  unit?: string;

  @IsOptional()
  @Transform(optionalTrimmedString)
  @IsString()
  size?: string | null;

  @OptionalNotNull()
  @IsEnum(CountMethod)
  countMethod?: CountMethod;

  @OptionalNotNull()
  @IsBoolean()
  critical?: boolean;

  @OptionalNotNull()
  @IsBoolean()
  reconciled?: boolean;

  @OptionalNotNull()
  @IsBoolean()
  active?: boolean;

  @OptionalNotNull()
  @IsBoolean()
  suggestAtClosing?: boolean;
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
  @Max(MAX_STOCK_COUNT, { message: atMostPieces('The par quantity') })
  parQty?: number;

  @IsOptional()
  @IsEnum(StockLevel)
  parLevel?: StockLevel;

  @IsOptional()
  @IsInt()
  @Min(0, { message: 'lowThreshold must be zero or greater' })
  @Max(MAX_STOCK_COUNT, { message: atMostPieces('The low threshold') })
  lowThreshold?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0, { message: 'urgentThreshold must be zero or greater' })
  @Max(MAX_STOCK_COUNT, { message: atMostPieces('The urgent threshold') })
  urgentThreshold?: number | null;
}

/** Far above any real count, so it is a typing mistake. */
const COUNT_TOO_LARGE = `This number is too large. The most for one item is ${MAX_STOCK_COUNT.toLocaleString('en-PH')}.`;

export class SubmitStockCountLineDto
  implements SubmitStockCountLineInput
{
  @IsUUID()
  inventoryItemId!: string;

  @IsOptional()
  @IsInt()
  @Min(0, { message: 'quantity must be zero or greater' })
  @Max(MAX_STOCK_COUNT, { message: COUNT_TOO_LARGE })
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
  @Max(MAX_STOCK_COUNT * STORAGE_QUARTERS_PER_UNIT, { message: COUNT_TOO_LARGE })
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

  // Only the word. The amounts are always worked out here (ADR 0041).
  @IsOptional()
  @IsEnum(SuggestionResponse)
  suggestionResponse?: SuggestionResponse;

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
  @Max(MAX_STOCK_COUNT, { message: 'quantity is too large' })
  quantity!: number;

  @IsInt({ message: 'storageQuarters must be a whole number of quarters' })
  @Min(0, { message: 'storageQuarters must be zero or greater' })
  @Max(MAX_STOCK_COUNT * STORAGE_QUARTERS_PER_UNIT, { message: 'storageQuarters is too large' })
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

  /** Null is an answer: the page showed no saved count. */
  @IsOptional()
  @IsUUID()
  seenStockCountId?: string | null;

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
