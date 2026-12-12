import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators';
import { CreateReportScheduleDto } from './report-schedules.dto';
import { ReportSchedulesService } from './report-schedules.service';

/** The reports the signed-in person gets by email. Open to everyone, like the Analytics page. */
@Controller('report-schedules')
export class ReportSchedulesController {
  constructor(private readonly schedules: ReportSchedulesService) {}

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.schedules.list(u);
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateReportScheduleDto) {
    return this.schedules.create(u, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.schedules.remove(u, id);
  }
}
