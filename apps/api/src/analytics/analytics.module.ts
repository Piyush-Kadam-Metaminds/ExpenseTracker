import { Module } from '@nestjs/common';
import { BudgetsModule } from '../budgets/budgets.module';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { TurnsInterceptor } from './turns';

@Module({ imports: [BudgetsModule], controllers: [AnalyticsController], providers: [AnalyticsService, TurnsInterceptor] })
export class AnalyticsModule {}
