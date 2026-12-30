import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@coffee-shop/shared';
import type {
  ClosingSuggestions,
  CountSheet,
  ExpectedAmounts,
  InventoryStaffOption,
  SubmittedStockCount,
} from '@coffee-shop/shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ClosingSuggestionsService } from './closing-suggestions.service';
import { ExpectedAmountsService } from './expected-amounts.service';
import { ExpectedAmountsDto, SubmitStockCountDto } from './inventory.dto';
import { StockCountsService } from './stock-counts.service';

@Controller('inventory/counts')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN, Role.STAFF)
export class StockCountsController {
  constructor(
    private readonly stockCountsService: StockCountsService,
    private readonly expectedAmounts: ExpectedAmountsService,
    private readonly suggestions: ClosingSuggestionsService,
  ) {}

  @Get('opening-sheet')
  openingSheet(): Promise<CountSheet> {
    return this.stockCountsService.openingSheet();
  }

  @Get('closing-sheet')
  closingSheet(): Promise<CountSheet> {
    return this.stockCountsService.closingSheet();
  }

  /** Beside the sheet, so a slow answer never holds up the count. */
  @Get('closing-suggestions')
  closingSuggestions(): Promise<ClosingSuggestions> {
    return this.suggestions.list();
  }

  @Get('staff')
  listActiveStaff(): Promise<InventoryStaffOption[]> {
    return this.stockCountsService.listActiveStaff();
  }

  /** Keeps the answers it is asked with, so it is not a GET. */
  @Post('expected-amounts')
  @HttpCode(HttpStatus.OK)
  showExpectedAmounts(
    @Body() input: ExpectedAmountsDto,
  ): Promise<ExpectedAmounts> {
    return this.expectedAmounts.show(input);
  }

  @Post()
  submit(
    @Body() input: SubmitStockCountDto,
  ): Promise<SubmittedStockCount> {
    return this.stockCountsService.submit(input);
  }
}
