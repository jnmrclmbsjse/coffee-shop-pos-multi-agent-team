import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@coffee-shop/shared';
import type {
  DrawerSalaryAdvance,
  DrawerSalaryEntry,
} from '@coffee-shop/shared';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import {
  AnswerDrawerSalaryDto,
  ConfirmDrawerSalaryDto,
} from './drawer-salary.dto';
import { DrawerSalaryService } from './drawer-salary.service';

@Controller('drawer-salaries')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class DrawerSalaryController {
  constructor(private readonly drawerSalaries: DrawerSalaryService) {}

  @Get()
  list(): Promise<DrawerSalaryEntry[]> {
    return this.drawerSalaries.list();
  }

  @Post(':id/confirm')
  confirm(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: ConfirmDrawerSalaryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<DrawerSalaryAdvance> {
    return this.drawerSalaries.confirm(id, input, request.user!.id);
  }

  @Put(':id/answer')
  @HttpCode(HttpStatus.NO_CONTENT)
  answer(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: AnswerDrawerSalaryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.drawerSalaries.answer(id, input.answer, request.user!.id);
  }
}
