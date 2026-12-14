import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Role } from '@prisma/client';
import { memoryStorage } from 'multer';
import { TwoStepService } from '../auth/two-step.service';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Roles } from '../common/decorators';
import { MAX_IMPORT_BYTES } from './people-import';
import { PeopleImportService } from './people-import.service';
import { CreateUserDto, ImportPeopleDto, UpdateUserDto } from './users.dto';
import { UsersService } from './users.service';

const listFile = () => FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_IMPORT_BYTES, files: 1, fields: 1 } });

@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly twoStep: TwoStepService,
    private readonly importer: PeopleImportService,
  ) {}

  @Get()
  @Roles(Role.ADMIN, Role.AUDITOR)
  list(@CurrentUser() actor: AuthUser) {
    return this.users.list(actor);
  }

  @Post()
  @Roles(Role.ADMIN)
  create(@CurrentUser() actor: AuthUser, @Body() dto: CreateUserDto) {
    return this.users.create(actor, dto);
  }

  /** Says what a CSV or Excel file with people would do. Saves nothing. */
  @Post('import/check')
  @HttpCode(200)
  @Roles(Role.ADMIN)
  @UseInterceptors(listFile())
  checkImport(@CurrentUser() actor: AuthUser, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.importer.check(actor, file);
  }

  @Post('import')
  @Roles(Role.ADMIN)
  @UseInterceptors(listFile())
  import(@CurrentUser() actor: AuthUser, @UploadedFile() file: Express.Multer.File | undefined, @Body() dto: ImportPeopleDto) {
    return this.importer.run(actor, file, dto.checked);
  }

  @Patch(':id')
  @Roles(Role.ADMIN)
  update(@CurrentUser() actor: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateUserDto) {
    return this.users.update(actor, id, dto);
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  @Roles(Role.ADMIN)
  deactivate(@CurrentUser() actor: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.deactivate(actor, id);
  }

  @Post(':id/reinvite')
  @HttpCode(200)
  @Roles(Role.ADMIN)
  reinvite(@CurrentUser() actor: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.reinvite(actor, id);
  }

  @Post(':id/reset-two-step')
  @HttpCode(204)
  @Roles(Role.ADMIN)
  resetTwoStep(@CurrentUser() actor: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.twoStep.reset(actor, id);
  }
}
