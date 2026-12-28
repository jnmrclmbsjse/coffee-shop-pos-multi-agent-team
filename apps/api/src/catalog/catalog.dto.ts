import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { MAX_ITEM_PRICE_CENTS } from '@coffee-shop/shared';
import {
  AtMost,
  IsDatabaseInteger,
  OptionalNotNull,
  ShortName,
} from '../request-fields';

// A product holds a few cups at most. This keeps the cups of a sale countable.
const MAX_PACKAGING_SERVINGS = 1_000;

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

const queryBoolean = ({ value }: { value: unknown }): unknown => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
};

export class CreateCategoryDto {
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'name must not be blank' })
  @ShortName()
  name!: string;

  @IsDatabaseInteger()
  sortWeight!: number;

  @IsBoolean()
  active!: boolean;

  @IsBoolean()
  freeUpsizeEligible!: boolean;
}

export class UpdateCategoryDto {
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

  @OptionalNotNull()
  @IsBoolean()
  freeUpsizeEligible?: boolean;
}

export class ReorderItemDto {
  @IsUUID()
  id!: string;

  @IsDatabaseInteger()
  sortWeight!: number;
}

export class ReorderDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ReorderItemDto)
  items!: ReorderItemDto[];
}

export class ProductSizeDto {
  @IsOptional()
  @IsUUID()
  id?: string;

  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'size name must not be blank' })
  @ShortName()
  name!: string;

  @IsInt()
  @Min(0, { message: 'priceCents must be zero or greater' })
  @AtMost(MAX_ITEM_PRICE_CENTS)
  priceCents!: number;

  @IsDatabaseInteger()
  sortWeight!: number;

  @IsBoolean()
  active!: boolean;

  @IsOptional()
  @IsUUID()
  cupInventoryItemId?: string | null;

  @IsOptional()
  @IsUUID()
  lidInventoryItemId?: string | null;
}

export class CreateProductDto {
  @IsUUID()
  categoryId!: string;

  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'name must not be blank' })
  name!: string;

  @IsBoolean()
  active!: boolean;

  @IsBoolean()
  available!: boolean;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsInt({
    message: 'packagingServings must be a whole number of 1 or greater',
  })
  @Min(1, {
    message: 'packagingServings must be a whole number of 1 or greater',
  })
  @AtMost(MAX_PACKAGING_SERVINGS)
  packagingServings?: number;

  @IsArray()
  @ArrayMinSize(1, { message: 'a product must have at least one size' })
  @ValidateNested({ each: true })
  @Type(() => ProductSizeDto)
  sizes!: ProductSizeDto[];
}

export class UpdateProductDto {
  @OptionalNotNull()
  @IsUUID()
  categoryId?: string;

  @OptionalNotNull()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'name must not be blank' })
  name?: string;

  @OptionalNotNull()
  @IsBoolean()
  active?: boolean;

  @OptionalNotNull()
  @IsBoolean()
  available?: boolean;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsInt({
    message: 'packagingServings must be a whole number of 1 or greater',
  })
  @Min(1, {
    message: 'packagingServings must be a whole number of 1 or greater',
  })
  @AtMost(MAX_PACKAGING_SERVINGS)
  packagingServings?: number;

  @OptionalNotNull()
  @IsArray()
  @ArrayMinSize(1, { message: 'a product must have at least one size' })
  @ValidateNested({ each: true })
  @Type(() => ProductSizeDto)
  sizes?: ProductSizeDto[];
}

export class ProductListQueryDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  search?: string;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @Transform(queryBoolean)
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsIn(['category', 'name', 'active'])
  sort?: 'category' | 'name' | 'active';
}

export class UpdateAvailabilityDto {
  @IsBoolean()
  available!: boolean;
}
