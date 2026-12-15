import { Module } from '@nestjs/common';
import { Vault } from '../common/vault';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { SsoController } from './sso.controller';
import { SsoService } from './sso.service';
import { TwoStepController } from './two-step.controller';
import { TwoStepService } from './two-step.service';

@Module({ controllers: [AuthController, SsoController, TwoStepController], providers: [AuthService, SsoService, TwoStepService, Vault], exports: [AuthService, TwoStepService, Vault] })
export class AuthModule {}
