import { Module } from '@nestjs/common';
import { BudgetsModule } from '../budgets/budgets.module';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';

@Module({ imports: [BudgetsModule], controllers: [AnalyticsController], providers: [AnalyticsService] })
export class AnalyticsModule {}
