import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PeopleImportService } from './people-import.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({ imports: [AuthModule], controllers: [UsersController], providers: [UsersService, PeopleImportService] })
export class UsersModule {}
