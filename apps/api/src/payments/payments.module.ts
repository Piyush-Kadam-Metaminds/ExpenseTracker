import { Module } from '@nestjs/common';
import { BankDetailsModule } from '../bank-details/bank-details.module';
import { BankFileController } from './bank-file.controller';
import { BankFileService } from './bank-file.service';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

@Module({ imports: [BankDetailsModule], controllers: [PaymentsController, BankFileController], providers: [PaymentsService, BankFileService] })
export class PaymentsModule {}
