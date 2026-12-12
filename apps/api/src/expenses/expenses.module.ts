import { Module } from '@nestjs/common';
import { BudgetsModule } from '../budgets/budgets.module';
import { ReceiptsController } from '../receipts/receipts.controller';
import { ReceiptsService } from '../receipts/receipts.service';
import { StorageService } from '../receipts/storage.service';
import { ExpensesController } from './expenses.controller';
import { ExpensesService } from './expenses.service';

@Module({
  imports: [BudgetsModule],
  controllers: [ExpensesController, ReceiptsController],
  providers: [ExpensesService, ReceiptsService, StorageService],
})
export class ExpensesModule {}
