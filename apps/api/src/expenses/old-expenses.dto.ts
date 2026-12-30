import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsUUID,
  Matches,
  ValidateNested,
} from 'class-validator';
import {
  MOST_OLD_EXPENSE_CHOICES,
  type SortOldExpensesInput,
} from '@coffee-shop/shared';

class OldExpenseChoiceDto {
  @Matches(/^[0-9a-f]{32}$/)
  wordingId!: string;

  @IsUUID()
  expenseCategoryId!: string;
}

export class SortOldExpensesDto implements SortOldExpensesInput {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MOST_OLD_EXPENSE_CHOICES)
  @ArrayUnique((choice: OldExpenseChoiceDto) => choice?.wordingId, {
    message: 'choices must have each wording once',
  })
  @ValidateNested({ each: true })
  @Type(() => OldExpenseChoiceDto)
  choices!: OldExpenseChoiceDto[];
}
