import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Role } from '@coffee-shop/shared';
import type { IngredientGuideReport } from '@coffee-shop/shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { IngredientGuideReportService } from './ingredient-guide-report.service';
import { StockGapsQueryDto } from './inventory.dto';

@Controller('inventory/ingredient-guide')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class IngredientGuideController {
  constructor(private readonly report: IngredientGuideReportService) {}

  @Get()
  getForDate(
    @Query() query: StockGapsQueryDto,
  ): Promise<IngredientGuideReport> {
    return this.report.getForDate(query.businessDate);
  }
}
