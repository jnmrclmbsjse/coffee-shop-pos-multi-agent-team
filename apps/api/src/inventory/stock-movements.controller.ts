import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@coffee-shop/shared';
import type {
  StockMovementHistory,
  StockMovementList,
  StockMovementListItem,
} from '@coffee-shop/shared';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import {
  CreateStockMovementDto,
  StockMovementHistoryQueryDto,
} from './inventory.dto';
import { StockMovementsService } from './stock-movements.service';

/** A till login is shared, so only an administrator's login names a person. */
function administratorId({ user }: AuthenticatedRequest): string | null {
  return user?.role === Role.ADMIN ? user.id : null;
}

@Controller('inventory/movements')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN, Role.STAFF)
export class StockMovementsController {
  constructor(
    private readonly stockMovementsService: StockMovementsService,
  ) {}

  @Get()
  list(): Promise<StockMovementList> {
    return this.stockMovementsService.list();
  }

  @Get('history')
  @Roles(Role.ADMIN)
  history(
    @Query() query: StockMovementHistoryQueryDto,
  ): Promise<StockMovementHistory> {
    return this.stockMovementsService.history(query);
  }

  @Post()
  create(
    @Body() input: CreateStockMovementDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<StockMovementListItem> {
    return this.stockMovementsService.create(input, administratorId(request));
  }

  @Post(':id/corrections')
  correct(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: CreateStockMovementDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<StockMovementListItem> {
    return this.stockMovementsService.correct(
      id,
      input,
      administratorId(request),
    );
  }
}
