import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { Vault } from '../common/vault';
import { BankDetailsController } from './bank-details.controller';
import { BankDetailsService } from './bank-details.service';

@Module({ imports: [AuthModule], controllers: [BankDetailsController], providers: [BankDetailsService, Vault], exports: [Vault] })
export class BankDetailsModule {}
