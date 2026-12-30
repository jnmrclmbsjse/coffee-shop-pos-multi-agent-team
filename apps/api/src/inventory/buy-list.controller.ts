import { Controller, Get, UseGuards } from '@nestjs/common';
import { Role } from '@coffee-shop/shared';
import type { RestockStatusResult } from '@coffee-shop/shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { BuyListService } from './buy-list.service';

/** Apart from Restock, because it has numbers staff must not see (ADR 0035). */
@Controller('inventory/buy-list')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class BuyListController {
  constructor(private readonly buyList: BuyListService) {}

  @Get()
  getBuyList(): Promise<RestockStatusResult> {
    return this.buyList.getBuyList();
  }
}
