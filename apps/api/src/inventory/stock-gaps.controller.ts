import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Role } from '@coffee-shop/shared';
import type { StockGapsReport } from '@coffee-shop/shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { StockGapsQueryDto } from './inventory.dto';
import { StockGapsService } from './stock-gaps.service';

@Controller('inventory/gaps')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class StockGapsController {
  constructor(private readonly stockGaps: StockGapsService) {}

  @Get()
  getForDate(@Query() query: StockGapsQueryDto): Promise<StockGapsReport> {
    return this.stockGaps.getForDate(query.businessDate);
  }
}
