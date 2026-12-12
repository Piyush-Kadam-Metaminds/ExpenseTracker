import { Body, Controller, Get, Header, HttpCode, Post, Put } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Roles } from '../common/decorators';
import { PreviewDto, SaveSetupDto } from './bank-file.dto';
import { BankFileService } from './bank-file.service';

/** How the company's bank wants its payment file. Admins set it; finance and auditors can look and check the preview. */
@Controller('bank-file-setup')
@Roles(Role.ADMIN)
export class BankFileController {
  constructor(private readonly files: BankFileService) {}

  @Get()
  @Roles(Role.ADMIN, Role.FINANCE, Role.AUDITOR)
  @Header('Cache-Control', 'no-store')
  get(@CurrentUser() u: AuthUser) {
    return this.files.getSetup(u);
  }

  @Put()
  @Header('Cache-Control', 'no-store')
  save(@CurrentUser() u: AuthUser, @Body() dto: SaveSetupDto) {
    return this.files.saveSetup(u, dto);
  }

  @Post('preview')
  @Roles(Role.ADMIN, Role.FINANCE, Role.AUDITOR)
  @HttpCode(200)
  preview(@Body() dto: PreviewDto) {
    return this.files.preview(dto.layout);
  }
}
