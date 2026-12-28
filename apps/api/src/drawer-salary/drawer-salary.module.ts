import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DrawerSalaryController } from './drawer-salary.controller';
import { DrawerSalaryService } from './drawer-salary.service';

@Module({
  imports: [AuthModule],
  controllers: [DrawerSalaryController],
  providers: [DrawerSalaryService],
})
export class DrawerSalaryModule {}
