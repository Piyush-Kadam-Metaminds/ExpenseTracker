import { Module } from '@nestjs/common';
import { BudgetsModule } from '../budgets/budgets.module';
import { ReceiptReaderService } from '../receipts/receipt-reader.service';
import { ReceiptsController } from '../receipts/receipts.controller';
import { ReceiptsService } from '../receipts/receipts.service';
import { StorageService } from '../receipts/storage.service';
import { RatesService } from '../rates/rates.service';
import { ApprovalLinksController } from './approval-links.controller';
import { ApprovalLinksService } from './approval-links.service';
import { ExpenseReportsController } from './expense-reports.controller';
import { ExpenseReportsService } from './expense-reports.service';
import { ExpensesController } from './expenses.controller';
import { ExpensesService } from './expenses.service';

@Module({
  imports: [BudgetsModule],
  controllers: [ApprovalLinksController, ExpenseReportsController, ExpensesController, ReceiptsController],
  providers: [ApprovalLinksService, ExpenseReportsService, ExpensesService, RatesService, ReceiptReaderService, ReceiptsService, StorageService],
})
export class ExpensesModule {}
