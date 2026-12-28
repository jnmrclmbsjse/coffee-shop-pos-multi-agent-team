import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CompensationModule } from '../compensation/compensation.module';
import { InventoryModule } from '../inventory/inventory.module';
import { ReportingModule } from '../reporting/reporting.module';
import { SchedulingModule } from '../scheduling/scheduling.module';
import { AlertsController } from './alerts.controller';
import { AlertsService } from './alerts.service';
import { ClosedDays } from './closed-days';

/** Only reads, and exports nothing, so no other part can depend on it. */
@Module({
  imports: [
    AuthModule,
    CompensationModule,
    InventoryModule,
    ReportingModule,
    SchedulingModule,
  ],
  controllers: [AlertsController],
  providers: [AlertsService, ClosedDays],
})
export class AlertsModule {}
