import { forwardRef, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RecipesModule } from '../recipes/recipes.module';
import { TradingDayModule } from '../trading-day/trading-day.module';
import { BuyListController } from './buy-list.controller';
import { BuyListService } from './buy-list.service';
import { ClosingSuggestionsService } from './closing-suggestions.service';
import { ExpectedAmountsService } from './expected-amounts.service';
import { IngredientGuideController } from './ingredient-guide.controller';
import { IngredientGuideReportService } from './ingredient-guide-report.service';
import { IngredientGuideService } from './ingredient-guide.service';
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
  imports: [AuthModule, RecipesModule, forwardRef(() => TradingDayModule)],
  controllers: [
    BuyListController,
    IngredientGuideController,
    InventoryItemsController,
    RestockController,
    StockCategoriesController,
    StockCountsController,
    StockGapsController,
    StockMovementsController,
  ],
  providers: [
    BuyListService,
    ClosingSuggestionsService,
    ExpectedAmountsService,
    IngredientGuideReportService,
    IngredientGuideService,
    InventoryItemsService,
    PackagingReconciliationService,
    RestockService,
    StockCategoriesService,
    StockCountsService,
    StockGapsService,
    StockMovementsService,
  ],
  exports: [
    IngredientGuideService,
    PackagingReconciliationService,
    RestockService,
    StockGapsService,
  ],
})
export class InventoryModule {}
