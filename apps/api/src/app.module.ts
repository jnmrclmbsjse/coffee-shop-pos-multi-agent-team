import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AlertsModule } from './alerts/alerts.module';
import { AppController } from './app.controller';
import { AuthModule } from './auth/auth.module';
import { NoStoreInterceptor } from './auth/no-store.interceptor';
import { CatalogModule } from './catalog/catalog.module';
import { CompensationModule } from './compensation/compensation.module';
import { DrawerSalaryModule } from './drawer-salary/drawer-salary.module';
import { ExpensesModule } from './expenses/expenses.module';
import { InventoryModule } from './inventory/inventory.module';
import { JournalModule } from './journal/journal.module';
import { OrdersModule } from './orders/orders.module';
import { PrismaModule } from './prisma/prisma.module';
import { RecipesModule } from './recipes/recipes.module';
import { ReportingModule } from './reporting/reporting.module';
import { SalesModule } from './sales/sales.module';
import { StaffModule } from './staff/staff.module';
import { TradingDayModule } from './trading-day/trading-day.module';
import { SchedulingModule } from './scheduling/scheduling.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../../.env', '.env'],
    }),
    PrismaModule,
    AlertsModule,
    AuthModule,
    CatalogModule,
    CompensationModule,
    DrawerSalaryModule,
    ExpensesModule,
    InventoryModule,
    JournalModule,
    OrdersModule,
    RecipesModule,
    ReportingModule,
    SalesModule,
    StaffModule,
    TradingDayModule,
    SchedulingModule,
  ],
  controllers: [AppController],
  providers: [
    {
      provide: APP_INTERCEPTOR,
      useClass: NoStoreInterceptor,
    },
  ],
})
export class AppModule {}
