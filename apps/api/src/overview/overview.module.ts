import { Module } from '@nestjs/common';
import { BudgetsModule } from '../budgets/budgets.module';
import { OverviewController } from './overview.controller';
import { OverviewService } from './overview.service';

@Module({ imports: [BudgetsModule], controllers: [OverviewController], providers: [OverviewService] })
export class OverviewModule {}
