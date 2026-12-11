import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Roles } from '../common/decorators';
import { CreateApprovalRuleDto, UpdateApprovalRuleDto } from './approval-rules.dto';
import { ApprovalRulesService } from './approval-rules.service';

@Controller('approval-rules')
export class ApprovalRulesController {
  constructor(private readonly rules: ApprovalRulesService) {}

  @Get()
  @Roles(Role.ADMIN, Role.AUDITOR)
  list(@CurrentUser() u: AuthUser) {
    return this.rules.list(u);
  }

  @Post()
  @Roles(Role.ADMIN)
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateApprovalRuleDto) {
    return this.rules.create(u, dto);
  }

  @Patch(':id')
  @Roles(Role.ADMIN)
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateApprovalRuleDto) {
    return this.rules.update(u, id, dto);
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.rules.remove(u, id);
  }
}
