import { Module } from '@nestjs/common';
import { BudgetsModule } from '../budgets/budgets.module';
import { ReceiptsController } from '../receipts/receipts.controller';
import { ReceiptsService } from '../receipts/receipts.service';
import { StorageService } from '../receipts/storage.service';
import { ApprovalLinksController } from './approval-links.controller';
import { ApprovalLinksService } from './approval-links.service';
import { ExpensesController } from './expenses.controller';
import { ExpensesService } from './expenses.service';

@Module({
  imports: [BudgetsModule],
  controllers: [ApprovalLinksController, ExpensesController, ReceiptsController],
  providers: [ApprovalLinksService, ExpensesService, ReceiptsService, StorageService],
})
export class ExpensesModule {}
