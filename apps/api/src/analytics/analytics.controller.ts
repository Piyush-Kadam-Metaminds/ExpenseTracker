import { Controller, Get, Header, Query, UseInterceptors } from '@nestjs/common';
import { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators';
import { ClaimsQuery, RegisterQuery, SliceQuery } from './analytics.dto';
import { AnalyticsService } from './analytics.service';
import { TurnsInterceptor } from './turns';

/** Open to everyone signed in, but each person's figures cover only the claims in their scope (see scopeOf). */
@Controller('analytics')
@UseInterceptors(TurnsInterceptor)
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('spend')
  spend(@CurrentUser() u: AuthUser, @Query() q: SliceQuery) {
    return this.analytics.spend(u, q);
  }

  @Get('budgets')
  budgets(@CurrentUser() u: AuthUser, @Query() q: SliceQuery) {
    return this.analytics.budgetsFor(u, q);
  }

  @Get('claims')
  claims(@CurrentUser() u: AuthUser, @Query() q: ClaimsQuery) {
    return this.analytics.claims(u, q);
  }

  @Get('claims.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment')
  @Header('Cache-Control', 'no-store')
  register(@CurrentUser() u: AuthUser, @Query() q: RegisterQuery) {
    return this.analytics.register(u, q);
  }
}
