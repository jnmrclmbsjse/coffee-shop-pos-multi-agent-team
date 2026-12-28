import { forwardRef, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { TradingDayModule } from '../trading-day/trading-day.module';
import { BuyListController } from './buy-list.controller';
import { ExpectedAmountsService } from './expected-amounts.service';
import { InventoryItemsController } from './inventory-items.controller';
import { InventoryItemsService } from './inventory-items.service';
import { PackagingReconciliationService } from './packaging-reconciliation.service';
import { RestockController } from './restock.controller';
import { RestockService } from './restock.service';
import { StockCountsController } from './stock-counts.controller';
import { StockCountsService } from './stock-counts.service';
import { StockCategoriesController } from './stock-categories.controller';
import { StockCategoriesService } from './stock-categories.service';
import { StockGapsController } from './stock-gaps.controller';
import { StockGapsService } from './stock-gaps.service';
import { StockMovementsController } from './stock-movements.controller';
import { StockMovementsService } from './stock-movements.service';

/** Manual open/close stock counts. This is not a live inventory ledger. */
@Module({
  imports: [AuthModule, forwardRef(() => TradingDayModule)],
  controllers: [
    BuyListController,
    InventoryItemsController,
    RestockController,
    StockCategoriesController,
    StockCountsController,
    StockGapsController,
    StockMovementsController,
  ],
  providers: [
    ExpectedAmountsService,
    InventoryItemsService,
    PackagingReconciliationService,
    RestockService,
    StockCategoriesService,
    StockCountsService,
    StockGapsService,
    StockMovementsService,
  ],
  exports: [PackagingReconciliationService, RestockService, StockGapsService],
})
export class InventoryModule {}
