import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { CashierSelectionModule } from '../sales/cashier-selection.module';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { JwtAuthGuard } from './jwt-auth.guard';
import { requireJwtSecret } from './jwt-secret';
import { RolesGuard } from './roles.guard';
import { AuthService } from './auth.service';
import { AuthAttemptThrottleService } from './auth-attempt-throttle.service';

@Module({
  imports: [
    UsersModule,
    CashierSelectionModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: requireJwtSecret(
          config.get<string>('JWT_SECRET'),
          process.env.NODE_ENV,
        ),
        signOptions: { expiresIn: '8h' },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthAttemptThrottleService,
    JwtAuthGuard,
    RolesGuard,
  ],
  exports: [JwtModule, UsersModule, AuthService, JwtAuthGuard, RolesGuard],
})
export class AuthModule {}
