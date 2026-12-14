import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Roles } from '../common/decorators';
import { FILERS } from '../common/roles';
import { ReceiptsService } from '../receipts/receipts.service';
import { BulkApproveDto, CheckExpenseDto, CommentDto, CreateExpenseDto, GstDto, ListExpensesQuery, MissingReceiptDto, OptionalCommentDto, PayDto, RateQuery, UpdateExpenseDto } from './expenses.dto';
import { ExpensesService } from './expenses.service';

@Controller('expenses')
export class ExpensesController {
  constructor(
    private readonly expenses: ExpensesService,
    private readonly receipts: ReceiptsService,
  ) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: ListExpensesQuery) {
    return this.expenses.list(u, q);
  }

  /** What one unit of a currency was worth in the company's own on a day. */
  @Get('rate')
  @Roles(...FILERS)
  rate(@CurrentUser() u: AuthUser, @Query() q: RateQuery) {
    return this.expenses.rate(u, q);
  }

  @Get(':id')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.expenses.get(u, id);
  }

  @Post()
  @Roles(...FILERS)
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateExpenseDto) {
    return this.expenses.create(u, dto);
  }

  /** Which spending rules a claim would break, while it is being filled in. */
  @Post('check')
  @HttpCode(200)
  @Roles(...FILERS)
  check(@CurrentUser() u: AuthUser, @Body() dto: CheckExpenseDto) {
    return this.expenses.check(u, dto);
  }

  @Patch(':id')
  @Roles(...FILERS)
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateExpenseDto) {
    return this.expenses.update(u, id, dto);
  }

  /** Declares that the receipt is missing, with the reason. */
  @Put(':id/missing-receipt')
  @Roles(...FILERS)
  missingReceipt(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MissingReceiptDto) {
    return this.expenses.declareMissingReceipt(u, id, dto.reason);
  }

  @Put(':id/gst')
  @Roles(Role.FINANCE, Role.ADMIN)
  updateGst(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: GstDto) {
    return this.expenses.updateGst(u, id, dto);
  }

  @Delete(':id')
  @Roles(...FILERS)
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    const keys = await this.expenses.remove(u, id);
    await this.receipts.removeFiles(keys);
  }

  @Post('bulk-approve')
  @HttpCode(200)
  bulkApprove(@CurrentUser() u: AuthUser, @Body() dto: BulkApproveDto) {
    return this.expenses.bulkApprove(u, dto);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @Roles(...FILERS)
  submit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.expenses.submit(u, id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  approve(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OptionalCommentDto) {
    return this.expenses.approve(u, id, dto.comment);
  }

  @Post(':id/reject')
  @HttpCode(200)
  reject(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CommentDto) {
    return this.expenses.reject(u, id, dto.comment);
  }

  @Post(':id/send-back')
  @HttpCode(200)
  sendBack(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CommentDto) {
    return this.expenses.sendBack(u, id, dto.comment);
  }

  @Post(':id/schedule')
  @HttpCode(200)
  @Roles(Role.FINANCE, Role.ADMIN)
  schedule(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OptionalCommentDto) {
    return this.expenses.schedule(u, id, dto.comment);
  }

  @Post(':id/pay')
  @HttpCode(200)
  @Roles(Role.FINANCE, Role.ADMIN)
  pay(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PayDto) {
    return this.expenses.pay(u, id, dto);
  }
}
