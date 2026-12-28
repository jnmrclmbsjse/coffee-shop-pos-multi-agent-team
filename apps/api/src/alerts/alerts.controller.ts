import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  type CashAlert,
  type CupsAlert,
  type JournalAlert,
  type PaydayAlert,
  Role,
  type SalaryAlert,
} from '@coffee-shop/shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { AlertsService } from './alerts.service';

/** One route for each alert, so one that fails never hides another. */
@Controller('alerts')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AlertsController {
  constructor(private readonly alerts: AlertsService) {}

  @Get('cash')
  cash(): Promise<CashAlert> {
    return this.alerts.getCash();
  }

  @Get('cups')
  cups(): Promise<CupsAlert> {
    return this.alerts.getCups();
  }

  @Get('payday')
  payday(): PaydayAlert {
    return this.alerts.getPayday();
  }

  @Get('salary')
  salary(): Promise<SalaryAlert> {
    return this.alerts.getSalary();
  }

  @Get('journal')
  journal(): Promise<JournalAlert> {
    return this.alerts.getJournal();
  }
}
