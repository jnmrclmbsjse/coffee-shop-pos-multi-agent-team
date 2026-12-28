import { DrawerSalaryAnswer } from '@coffee-shop/shared';
import type {
  AnswerDrawerSalaryInput,
  ConfirmDrawerSalaryInput,
} from '@coffee-shop/shared';
import { IsEnum, IsUUID } from 'class-validator';

export class ConfirmDrawerSalaryDto implements ConfirmDrawerSalaryInput {
  @IsUUID()
  clientGeneratedId!: string;
}

export class AnswerDrawerSalaryDto implements AnswerDrawerSalaryInput {
  @IsEnum(DrawerSalaryAnswer)
  answer!: DrawerSalaryAnswer;
}
