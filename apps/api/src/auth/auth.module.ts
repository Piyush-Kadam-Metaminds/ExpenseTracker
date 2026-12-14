import { Module } from '@nestjs/common';
import { Vault } from '../common/vault';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { TwoStepController } from './two-step.controller';
import { TwoStepService } from './two-step.service';

@Module({ controllers: [AuthController, TwoStepController], providers: [AuthService, TwoStepService, Vault], exports: [AuthService, TwoStepService, Vault] })
export class AuthModule {}
