import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@coffee-shop/shared';
import type {
  BusinessDayList,
  CashMovement,
  CashMovementList,
  CurrentOpenBusinessDay,
  DayClosing,
  LatestDayClosing,
  TradingDayClosingSummary,
} from '@coffee-shop/shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { IngredientGuideService } from '../inventory/ingredient-guide.service';
import {
  AmendCashMovementDto,
  CloseBusinessDayDto,
  CreateCashMovementDto,
  OpenBusinessDayDto,
} from './trading-day.dto';
import { TradingDayService } from './trading-day.service';

@Controller('trading-day')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN, Role.STAFF)
export class TradingDayController {
  constructor(
    private readonly tradingDayService: TradingDayService,
    private readonly ingredientGuide: IngredientGuideService,
  ) {}

  @Get('current')
  current(): Promise<CurrentOpenBusinessDay> {
    return this.tradingDayService.getCurrentOpenDay();
  }

  @Get()
  list(): Promise<BusinessDayList> {
    return this.tradingDayService.listBusinessDays();
  }

  @Get('current/closing-summary')
  closingSummary(): Promise<TradingDayClosingSummary> {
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
