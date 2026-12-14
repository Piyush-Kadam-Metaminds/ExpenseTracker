import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Roles } from '../common/decorators';
import { PolicyRuleDto } from './policy-rules.dto';
import { PolicyRulesService } from './policy-rules.service';

@Controller('policy-rules')
export class PolicyRulesController {
  constructor(private readonly rules: PolicyRulesService) {}

  @Get()
  @Roles(Role.ADMIN, Role.AUDITOR)
  list(@CurrentUser() u: AuthUser) {
    return this.rules.list(u);
  }

  @Post()
  @Roles(Role.ADMIN)
  create(@CurrentUser() u: AuthUser, @Body() dto: PolicyRuleDto) {
    return this.rules.create(u, dto);
  }

  @Put(':id')
  @Roles(Role.ADMIN)
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PolicyRuleDto) {
    return this.rules.update(u, id, dto);
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.rules.remove(u, id);
  }
}
