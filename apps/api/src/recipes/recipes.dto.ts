import {
  RecipeUse,
  type SaveRecipeInput,
  type SaveRecipeLine,
  StockBaseUnit,
} from '@coffee-shop/shared';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsUUID,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

const isAmount = ({ use }: SaveRecipeLineDto) => use === RecipeUse.AMOUNT;
/** An amount next to "not used" is refused, so it is never lost silently. */
const isAmountOrSent =
  (field: 'amount' | 'unit') => (line: SaveRecipeLineDto) =>
    isAmount(line) || line[field] !== undefined;

/** The database reads an id in upper case as the same id. */
const sameId = (id: unknown) => String(id).toLowerCase();

export class SaveRecipeLineDto implements SaveRecipeLine {
  @IsUUID()
  inventoryItemId!: string;

  @IsEnum(RecipeUse)
  use!: RecipeUse;

  @ValidateIf(isAmountOrSent('amount'))
  @IsNumber()
  amount?: number;

  @ValidateIf(isAmountOrSent('unit'))
  @IsEnum(StockBaseUnit)
  unit?: StockBaseUnit;
}

export class SaveRecipeSizeDto {
  @IsUUID()
  sizeId!: string;

  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique((line: SaveRecipeLineDto) => sameId(line.inventoryItemId), {
    message: 'An ingredient can appear only once in a size',
  })
  @ValidateNested({ each: true })
  @Type(() => SaveRecipeLineDto)
  lines!: SaveRecipeLineDto[];
}

export class SaveRecipeDto implements SaveRecipeInput {
  @IsUUID()
  clientGeneratedId!: string;

  @IsInt()
  @Min(0)
  basedOnNumber!: number;

  /** A page that was opened before the mark existed does not send it. */
  @IsBoolean()
  usesNoIngredients = false;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ArrayUnique((size: SaveRecipeSizeDto) => sameId(size.sizeId), {
    message: 'A size can appear only once',
  })
  @ValidateNested({ each: true })
  @Type(() => SaveRecipeSizeDto)
  sizes!: SaveRecipeSizeDto[];
}
