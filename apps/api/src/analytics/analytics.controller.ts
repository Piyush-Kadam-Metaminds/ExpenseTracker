import { Controller, Get, Header, Query, StreamableFile, UseInterceptors } from '@nestjs/common';
import { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators';
import { ClaimsQuery, GstFileQuery, GstQuery, PagedRange, RangeQuery, RegisterQuery, SliceQuery } from './analytics.dto';
import { AnalyticsService } from './analytics.service';
import { PDF, XLSX } from './file-types';
import { GstService } from './gst.service';
import { ItService } from './it.service';
import { ReportsService } from './reports.service';
import { TurnsInterceptor } from './turns';

/** Open to everyone signed in, but each person's figures cover only the claims in their scope (see scopeOf). */
@Controller('analytics')
@UseInterceptors(TurnsInterceptor)
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly reports: ReportsService,
    private readonly tax: GstService,
    private readonly it: ItService,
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

  @Get('it')
  itSpend(@CurrentUser() u: AuthUser, @Query() q: RangeQuery) {
    return this.it.report(u, q);
  }

  @Get('it/hardware')
  hardware(@CurrentUser() u: AuthUser, @Query() q: PagedRange) {
    return this.it.hardware(u, q);
  }

  @Get('it.xlsx')
  @Header('Cache-Control', 'no-store')
  async itXlsx(@CurrentUser() u: AuthUser, @Query() q: RangeQuery) {
    return file(await this.it.xlsx(u, q), XLSX);
  }

  @Get('gst')
  gst(@CurrentUser() u: AuthUser, @Query() q: GstQuery) {
    return this.tax.report(u, q);
  }

  @Get('gst.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment')
  @Header('Cache-Control', 'no-store')
  gstCsv(@CurrentUser() u: AuthUser, @Query() q: GstFileQuery) {
    return this.tax.csv(u, q);
  }

  @Get('gst.xlsx')
  @Header('Cache-Control', 'no-store')
  async gstXlsx(@CurrentUser() u: AuthUser, @Query() q: GstFileQuery) {
    return file(await this.tax.xlsx(u, q), XLSX);
  }

  @Get('gst.pdf')
  @Header('Cache-Control', 'no-store')
  async gstPdf(@CurrentUser() u: AuthUser, @Query() q: GstFileQuery) {
    return file(await this.tax.pdf(u, q), PDF);
  }
}

const file = (content: Buffer, type: string) => new StreamableFile(content, { type, disposition: 'attachment', length: content.length });
