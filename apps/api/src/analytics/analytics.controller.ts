import { Controller, Get, Header, Query, StreamableFile, UseInterceptors } from '@nestjs/common';
import { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators';
import { ClaimsQuery, RegisterQuery, SliceQuery } from './analytics.dto';
import { AnalyticsService } from './analytics.service';
import { ReportsService } from './reports.service';
import { TurnsInterceptor } from './turns';

/** Open to everyone signed in, but each person's figures cover only the claims in their scope (see scopeOf). */
@Controller('analytics')
@UseInterceptors(TurnsInterceptor)
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly reports: ReportsService,
  ) {}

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
    return this.reports.registerCsv(u, q);
  }

  @Get('claims.xlsx')
  @Header('Cache-Control', 'no-store')
  async registerXlsx(@CurrentUser() u: AuthUser, @Query() q: RegisterQuery) {
    return file(await this.reports.registerXlsx(u, q), XLSX);
  }

  @Get('claims.pdf')
  @Header('Cache-Control', 'no-store')
  async registerPdf(@CurrentUser() u: AuthUser, @Query() q: RegisterQuery) {
    return file(await this.reports.registerPdf(u, q), PDF);
  }

  @Get('summary.xlsx')
  @Header('Cache-Control', 'no-store')
  async summaryXlsx(@CurrentUser() u: AuthUser, @Query() q: SliceQuery) {
    return file(await this.reports.summaryXlsx(u, q), XLSX);
  }

  @Get('summary.pdf')
  @Header('Cache-Control', 'no-store')
  async summaryPdf(@CurrentUser() u: AuthUser, @Query() q: SliceQuery) {
    return file(await this.reports.summaryPdf(u, q), PDF);
  }
}

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PDF = 'application/pdf';
const file = (content: Buffer, type: string) => new StreamableFile(content, { type, disposition: 'attachment', length: content.length });
