import { Body, Controller, Delete, Get, Header, HttpCode, Put } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Roles } from '../common/decorators';
import { SaveBankDetailsDto } from './bank-details.dto';
import { BankDetailsService } from './bank-details.service';

/** For anyone who can file claims. A person whose only role is Auditor is never reimbursed. */
@Controller('me/bank-details')
@Roles(Role.EMPLOYEE, Role.MANAGER, Role.FINANCE, Role.ADMIN)
export class BankDetailsController {
  constructor(private readonly bankDetails: BankDetailsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  get(@CurrentUser() u: AuthUser) {
    return this.bankDetails.get(u);
  }

  @Put()
  @Header('Cache-Control', 'no-store')
  save(@CurrentUser() u: AuthUser, @Body() dto: SaveBankDetailsDto) {
    return this.bankDetails.save(u, dto);
  }

  @Delete()
  @HttpCode(204)
  remove(@CurrentUser() u: AuthUser): Promise<void> {
    return this.bankDetails.remove(u);
  }
}
