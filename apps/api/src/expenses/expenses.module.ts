import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ExpenseCategoriesController } from './expense-categories.controller';
import { ExpenseCategoriesService } from './expense-categories.service';
import { OldExpensesController } from './old-expenses.controller';
import { OldExpensesService } from './old-expenses.service';

@Module({
  imports: [AuthModule],
  controllers: [ExpenseCategoriesController, OldExpensesController],
  providers: [ExpenseCategoriesService, OldExpensesService],
})
export class ExpensesModule {}
