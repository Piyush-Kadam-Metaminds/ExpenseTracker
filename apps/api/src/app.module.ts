import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { AnalyticsModule } from './analytics/analytics.module';
import { ApprovalsModule } from './approvals/approvals.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { BankDetailsModule } from './bank-details/bank-details.module';
import { BudgetsModule } from './budgets/budgets.module';
import { AuthGuard } from './common/auth.guard';
import { APP_ENV, AppEnv, loadEnv } from './config/env';
import { DelegationsModule } from './delegations/delegations.module';
import { ExpensesModule } from './expenses/expenses.module';
import { HealthController } from './health/health.controller';
import { NotificationsModule } from './notifications/notifications.module';
import { OrgModule } from './org/org.module';
import { OverviewModule } from './overview/overview.module';
import { PaymentsModule } from './payments/payments.module';
import { PoliciesModule } from './policies/policies.module';
import { PrismaModule } from './prisma/prisma.module';
import { UsersModule } from './users/users.module';

@Global()
@Module({
  providers: [{ provide: APP_ENV, useFactory: loadEnv }],
  exports: [APP_ENV],
})
class EnvModule {}

@Module({
  imports: [
    EnvModule,
    PrismaModule,
    JwtModule.registerAsync({
      global: true,
      inject: [APP_ENV],
      useFactory: (env: AppEnv) => ({
        secret: env.jwtSecret,
        signOptions: { expiresIn: env.jwtExpiresIn as `${number}h`, algorithm: 'HS256' },
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
    NotificationsModule,
    AuthModule,
    UsersModule,
    OrgModule,
    ExpensesModule,
    ApprovalsModule,
    DelegationsModule,
    BudgetsModule,
    PoliciesModule,
    PaymentsModule,
    BankDetailsModule,
    AnalyticsModule,
    AuditModule,
    OverviewModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
