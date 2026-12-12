import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Roles } from '../common/decorators';
import { CreateBatchDto, ListBatchesQuery, PayBatchDto, UpdateBatchDto } from './payments.dto';
import { PaymentsService } from './payments.service';

/** Finance and admins pay claims in batches; auditors can look. */
@Controller('payment-batches')
@Roles(Role.FINANCE, Role.ADMIN)
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get()
  @Roles(Role.FINANCE, Role.ADMIN, Role.AUDITOR)
  list(@CurrentUser() u: AuthUser, @Query() q: ListBatchesQuery) {
    return this.payments.list(u, q);
  }

  /** Approved claims not in a batch yet, grouped by employee. */
  @Get('queue')
  @Roles(Role.FINANCE, Role.ADMIN, Role.AUDITOR)
  queue(@CurrentUser() u: AuthUser) {
    return this.payments.queue(u);
  }

  @Get(':id')
  @Roles(Role.FINANCE, Role.ADMIN, Role.AUDITOR)
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.get(u, id);
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateBatchDto) {
    return this.payments.create(u, dto);
  }

  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBatchDto) {
    return this.payments.update(u, id, dto);
  }

  @Post(':id/pay')
  @HttpCode(200)
  pay(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PayBatchDto) {
    return this.payments.pay(u, id, dto);
  }

  /** The file to upload to the bank. A POST, because every download is recorded. */
  @Post(':id/bank-file')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  bankFile(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.bankFile(u, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.cancel(u, id);
  }

  /** Takes one employee out of an open batch; their claims go back to the queue. */
  @Delete(':id/payouts/:payoutId')
  removePayout(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('payoutId', ParseUUIDPipe) payoutId: string) {
    return this.payments.removePayout(u, id, payoutId);
  }
}
