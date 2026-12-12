import { Module } from '@nestjs/common';
import { ApprovalRulesController } from './approval-rules.controller';
import { ApprovalRulesService } from './approval-rules.service';
import { EscalationService } from './escalation.service';

@Module({ controllers: [ApprovalRulesController], providers: [ApprovalRulesService, EscalationService] })
export class ApprovalsModule {}
