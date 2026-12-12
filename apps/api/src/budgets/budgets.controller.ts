import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Roles } from '../common/decorators';
import { CreateBudgetDto, ListBudgetsQuery, UpdateBudgetDto } from './budgets.dto';
import { BudgetsService } from './budgets.service';

@Controller('budgets')
export class BudgetsController {
  constructor(private readonly budgets: BudgetsService) {}

  /** Open to everyone signed in, but each person gets only the budgets they may see. */
  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: ListBudgetsQuery) {
    return this.budgets.list(u, q);
  }

  @Post()
  @Roles(Role.FINANCE, Role.ADMIN)
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateBudgetDto) {
    return this.budgets.create(u, dto);
  }

  @Patch(':id')
  @Roles(Role.FINANCE, Role.ADMIN)
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBudgetDto) {
    return this.budgets.update(u, id, dto);
  }

  @Delete(':id')
  @Roles(Role.FINANCE, Role.ADMIN)
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.budgets.remove(u, id);
  }
}
