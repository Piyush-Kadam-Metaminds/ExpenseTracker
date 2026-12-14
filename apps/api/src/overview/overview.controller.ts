import { Controller, Get } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Roles } from '../common/decorators';
import { OverviewService } from './overview.service';

@Controller('overview')
export class OverviewController {
  constructor(private readonly overview: OverviewService) {}

  @Get()
  @Roles(Role.ADMIN, Role.FINANCE, Role.AUDITOR)
  get(@CurrentUser() u: AuthUser) {
    return this.overview.get(u);
  }
}
