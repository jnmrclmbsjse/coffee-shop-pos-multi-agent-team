import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@coffee-shop/shared';
import type {
  DailyInventoryReport,
  ExpenseReport,
  ReportingDashboardWithReopenings,
  OrderHistoryDetailWithVoid,
  OrderHistoryListWithVoids,
  ProductSales,
  SalesRangeReportWithReopenings,
} from '@coffee-shop/shared';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import {
  DailyInventoryQueryDto,
  OrderHistoryListQueryDto,
  ReportingRangeQueryDto,
} from './reporting.dto';
import { ReportingService } from './reporting.service';

@Controller('reporting')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class ReportingController {
  constructor(private readonly reportingService: ReportingService) {}

  @Get('dashboard')
  dashboard(): Promise<ReportingDashboardWithReopenings> {
    return this.reportingService.getDashboard();
  }

  @Get('daily-inventory')
  dailyInventory(
    @Query() query: DailyInventoryQueryDto,
  ): Promise<DailyInventoryReport> {
    return this.reportingService.getDailyInventory(query.date);
  }

  @Get('report')
  report(
    @Query() query: ReportingRangeQueryDto,
  ): Promise<SalesRangeReportWithReopenings> {
    return this.reportingService.getReport(query.from, query.to);
  }

  @Get('product-sales/all-time')
  allTimeProductSales(): Promise<ProductSales[]> {
    return this.reportingService.getAllTimeProductSales();
  }

  @Get('expenses')
  expenses(
    @Query() query: ReportingRangeQueryDto,
  ): Promise<ExpenseReport> {
    return this.reportingService.getExpenseReport(query.from, query.to);
  }

  @Get('report.csv')
  async reportCsv(
    @Query() query: ReportingRangeQueryDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<string> {
    const report = await this.reportingService.getReport(
      query.from,
      query.to,
    );
    response.type('text/csv');
    response.attachment(
      `ucm-report-${query.from}_to_${query.to}.csv`,
    );
    return this.reportingService.toCsv(report);
  }

  @Get('order-history')
  orderHistory(
    @Query() query: OrderHistoryListQueryDto,
  ): Promise<OrderHistoryListWithVoids> {
    return this.reportingService.getOrderHistory(query);
  }

  @Get('order-history/:id')
  orderHistoryDetail(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<OrderHistoryDetailWithVoid> {
    return this.reportingService.getOrderHistoryDetail(id);
  }
}
