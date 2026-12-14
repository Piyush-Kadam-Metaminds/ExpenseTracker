import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Roles } from '../common/decorators';
import { FILERS } from '../common/roles';
import { AddExpensesDto, ListReportsQuery, ReportTitleDto } from './expense-reports.dto';
import { ExpenseReportsService } from './expense-reports.service';

@Controller('expense-reports')
export class ExpenseReportsController {
  constructor(private readonly reports: ExpenseReportsService) {}

  /** The caller's own. */
  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: ListReportsQuery) {
    return this.reports.list(u, q);
  }

  @Get(':id')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.reports.get(u, id);
  }

  @Post()
  @Roles(...FILERS)
  create(@CurrentUser() u: AuthUser, @Body() dto: ReportTitleDto) {
    return this.reports.create(u, dto.title);
  }

  @Patch(':id')
  @Roles(...FILERS)
  rename(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReportTitleDto) {
    return this.reports.rename(u, id, dto.title);
  }

  /** Removes the report. Its claims stay. */
  @Delete(':id')
  @HttpCode(204)
  @Roles(...FILERS)
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.reports.remove(u, id);
  }

  @Post(':id/expenses')
  @HttpCode(200)
  @Roles(...FILERS)
  add(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddExpensesDto) {
    return this.reports.add(u, id, dto.expenseIds);
  }

  /** Submits every claim in it that is not submitted yet, or none if one of them is not ready. */
  @Post(':id/submit')
  @HttpCode(200)
  @Roles(...FILERS)
  submit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.reports.submit(u, id);
  }
}
