import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RecipesModule } from '../recipes/recipes.module';
import { SalesModule } from '../sales/sales.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [AuthModule, RecipesModule, SalesModule],
  controllers: [OrdersController],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
