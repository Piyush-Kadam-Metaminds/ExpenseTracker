import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BankDetailsController } from './bank-details.controller';
import { BankDetailsService } from './bank-details.service';

@Module({ imports: [AuthModule], controllers: [BankDetailsController], providers: [BankDetailsService], exports: [AuthModule] })
export class BankDetailsModule {}
