import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators';
import { AddDeviceDto } from './push.dto';
import { PushService } from './push.service';

/** Each person's own devices that show notifications. */
@Controller('push')
export class PushController {
  constructor(private readonly push: PushService) {}

  @Get()
  settings(@CurrentUser() u: AuthUser) {
    return this.push.settings(u);
  }

  @Post('devices')
  add(@CurrentUser() u: AuthUser, @Body() dto: AddDeviceDto, @Headers('user-agent') userAgent?: string) {
    return this.push.addDevice(u, dto, userAgent);
  }

  @Delete('devices/:id')
  @HttpCode(204)
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.push.removeDevice(u, id);
  }
}
