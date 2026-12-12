import { ReportFormat, ReportFrequency, ReportKind } from '@prisma/client';
import { IsEnum } from 'class-validator';

export class CreateReportScheduleDto {
  @IsEnum(ReportKind)
  report: ReportKind;

  @IsEnum(ReportFormat)
  format: ReportFormat;

  @IsEnum(ReportFrequency)
  frequency: ReportFrequency;
}
