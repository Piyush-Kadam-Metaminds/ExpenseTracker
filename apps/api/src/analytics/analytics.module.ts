import { Module } from '@nestjs/common';
import { BudgetsModule } from '../budgets/budgets.module';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { ReportMailerService } from './report-mailer.service';
import { ReportSchedulesController } from './report-schedules.controller';
import { ReportSchedulesService } from './report-schedules.service';
import { ReportsService } from './reports.service';
import { ReportTurns, TurnsInterceptor } from './turns';

@Module({
  imports: [BudgetsModule],
  controllers: [AnalyticsController, ReportSchedulesController],
  providers: [AnalyticsService, ReportsService, ReportTurns, TurnsInterceptor, ReportSchedulesService, ReportMailerService],
})
export class AnalyticsModule {}
