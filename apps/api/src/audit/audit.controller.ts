import { Controller, Get, Query } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Roles } from '../common/decorators';
import { AuditQuery } from './audit.dto';
import { AuditService } from './audit.service';

/** Read only, like the log itself. */
@Controller('audit')
@Roles(Role.ADMIN, Role.AUDITOR)
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: AuditQuery) {
    return this.audit.list(u.tenantId, q);
  }
}
