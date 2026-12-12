import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Roles } from '../common/decorators';
import { FILERS } from '../common/roles';
import { CreateDelegationDto, ListDelegationsQuery } from './delegations.dto';
import { DelegationsService } from './delegations.service';

@Controller('delegations')
export class DelegationsController {
  constructor(private readonly delegations: DelegationsService) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: ListDelegationsQuery) {
    return this.delegations.list(u, q.scope ?? 'mine');
  }

  @Get('candidates')
  @Roles(...FILERS)
  candidates(@CurrentUser() u: AuthUser) {
    return this.delegations.candidates(u);
  }

  @Post()
  @Roles(...FILERS)
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateDelegationDto) {
    return this.delegations.create(u, dto);
  }

  @Delete(':id')
  @Roles(...FILERS)
  @HttpCode(204)
  async cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.delegations.cancel(u, id);
  }
}
