import { Body, Controller, Get, Put, Req, UseGuards } from '@nestjs/common';
import { Role } from '@coffee-shop/shared';
import type { OldExpenseList } from '@coffee-shop/shared';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { SortOldExpensesDto } from './old-expenses.dto';
import { OldExpensesService } from './old-expenses.service';

@Controller('old-expenses')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class OldExpensesController {
  constructor(private readonly oldExpenses: OldExpensesService) {}

  @Get()
  list(): Promise<OldExpenseList> {
    return this.oldExpenses.list();
  }

  @Put('categories')
  sort(
    @Body() input: SortOldExpensesDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<OldExpenseList> {
    return this.oldExpenses.sort(input, request.user!.id);
  }
}
