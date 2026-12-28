import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@coffee-shop/shared';
import type {
  ExpenseCategory,
  ManagedExpenseCategory,
} from '@coffee-shop/shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import {
  CreateExpenseCategoryDto,
  OrderExpenseCategoriesDto,
  UpdateExpenseCategoryDto,
} from './expense-categories.dto';
import { ExpenseCategoriesService } from './expense-categories.service';

/** A category is hidden, never deleted, so there is no delete route. */
@Controller('expense-categories')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class ExpenseCategoriesController {
  constructor(private readonly categories: ExpenseCategoriesService) {}

  @Get()
  @Roles(Role.ADMIN, Role.STAFF)
  listVisible(): Promise<ExpenseCategory[]> {
    return this.categories.listVisible();
  }

  @Get('all')
  listAll(): Promise<ManagedExpenseCategory[]> {
    return this.categories.listAll();
  }

  @Post()
  create(
    @Body() input: CreateExpenseCategoryDto,
  ): Promise<ManagedExpenseCategory> {
    return this.categories.create(input);
  }

  @Put('order')
  order(
    @Body() input: OrderExpenseCategoriesDto,
  ): Promise<ManagedExpenseCategory[]> {
    return this.categories.order(input.ids);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: UpdateExpenseCategoryDto,
  ): Promise<ManagedExpenseCategory> {
    return this.categories.update(id, input);
  }
}
