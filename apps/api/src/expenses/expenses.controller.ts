import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Roles } from '../common/decorators';
import { ReceiptsService } from '../receipts/receipts.service';
import { CommentDto, CreateExpenseDto, ListExpensesQuery, OptionalCommentDto, PayDto, UpdateExpenseDto } from './expenses.dto';
import { ExpensesService } from './expenses.service';

const FILERS = [Role.EMPLOYEE, Role.MANAGER, Role.FINANCE, Role.ADMIN];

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

  @Get(':id')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.expenses.get(u, id);
  }

  // Auditors are read-only: filing a claim needs one of the working roles.
  @Post()
  @Roles(...FILERS)
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateExpenseDto) {
    return this.expenses.create(u, dto);
  }

  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateExpenseDto) {
    return this.expenses.update(u, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    const keys = await this.expenses.remove(u, id);
    await this.receipts.removeFiles(keys);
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
