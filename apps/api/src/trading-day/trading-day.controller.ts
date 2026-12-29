import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@coffee-shop/shared';
import type {
  BusinessDayList,
  CashMovement,
  CashMovementList,
  CurrentOpenBusinessDay,
  CurrentOpenBusinessDayWithReopening,
  DayClosing,
  DayClosingHistory,
  DayReopening,
  LatestDayClosing,
  TradingDayClosingSummaryWithReopening,
} from '@coffee-shop/shared';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { DayReopeningService } from './day-reopening.service';
import { IngredientGuideService } from '../inventory/ingredient-guide.service';
import {
  AmendCashMovementDto,
  CloseBusinessDayDto,
  CreateCashMovementDto,
  OpenBusinessDayDto,
  ReopenBusinessDayDto,
} from './trading-day.dto';
import { TradingDayService } from './trading-day.service';

@Controller('trading-day')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN, Role.STAFF)
export class TradingDayController {
  constructor(
    private readonly tradingDayService: TradingDayService,
    private readonly dayReopeningService: DayReopeningService,
    private readonly ingredientGuide: IngredientGuideService,
  ) {}

  @Get('current')
  current(): Promise<CurrentOpenBusinessDayWithReopening> {
    return this.tradingDayService.getCurrentOpenDay();
  }

  @Get()
  list(): Promise<BusinessDayList> {
    return this.tradingDayService.listBusinessDays();
  }

  @Get('current/closing-summary')
  closingSummary(): Promise<TradingDayClosingSummaryWithReopening> {
    return this.tradingDayService.getClosingSummary();
  }

  @Get('latest-closing')
  latestClosing(): Promise<LatestDayClosing> {
    return this.tradingDayService.getLatestClosing();
  }

  @Get('current/cash-movements')
  cashMovements(): Promise<CashMovementList> {
    return this.tradingDayService.getCashMovements();
  }

  @Post('open')
  open(
    @Body() input: OpenBusinessDayDto,
  ): Promise<CurrentOpenBusinessDay> {
    return this.tradingDayService.open(input);
  }

  @Post('close')
  async close(@Body() input: CloseBusinessDayDto): Promise<DayClosing> {
    const closing = await this.tradingDayService.close(input);
    // After the day is closed, so it can never stop that (ADR 0038).
    await this.ingredientGuide.saveForClosing(closing.id);
    return closing;
  }

  @Post(':id/reopen')
  @Roles(Role.ADMIN)
  reopen(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: ReopenBusinessDayDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<DayReopening> {
    return this.dayReopeningService.reopen(id, input, request.user!.id);
  }

  @Get(':id/closings')
  @Roles(Role.ADMIN)
  closings(
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<DayClosingHistory> {
    return this.dayReopeningService.closingHistory(id);
  }

  @Post('cash-movements')
  recordCashMovement(
    @Body() input: CreateCashMovementDto,
  ): Promise<CashMovement> {
    return this.tradingDayService.recordCashMovement(input);
  }

  @Post('cash-movements/:id/amendments')
  amendCashMovement(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: AmendCashMovementDto,
  ): Promise<CashMovement> {
    return this.tradingDayService.amendCashMovement(id, input);
  }
}
