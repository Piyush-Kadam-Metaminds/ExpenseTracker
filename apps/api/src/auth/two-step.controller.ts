import { Body, Controller, Get, Header, HttpCode, Inject, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators';
import { APP_ENV, AppEnv } from '../config/env';
import { CodeDto, ConfirmChangeDto } from './auth.dto';
import { AuthService } from './auth.service';
import { setSession } from './cookies';
import { TwoStepService } from './two-step.service';

/** The signed-in person's own second step. Every change asks for the password, and for a code once there is an app. */
@Controller('me/two-step')
export class TwoStepController {
  constructor(
    private readonly auth: AuthService,
    private readonly twoStep: TwoStepService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  @Get()
  get(@CurrentUser() u: AuthUser) {
    return this.twoStep.status(u);
  }

  @Post('app')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async offer(@CurrentUser() u: AuthUser, @Body() dto: ConfirmChangeDto) {
    await this.confirm(u, dto);
    return this.twoStep.offerApp(u);
  }

  @Post('app/confirm')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async accept(@CurrentUser() u: AuthUser, @Body() dto: CodeDto, @Res({ passthrough: true }) res: Response) {
    const recoveryCodes = await this.twoStep.acceptApp(u, dto.code);
    // Their other sessions have just ended, and this one would have too.
    setSession(res, await this.auth.sign(u, true), this.env);
    return { recoveryCodes };
  }

  @Post('app/remove')
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Body() dto: ConfirmChangeDto, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.confirm(u, dto);
    await this.twoStep.removeApp(u);
    setSession(res, await this.auth.sign(u, true), this.env);
  }

  @Post('recovery-codes')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async renew(@CurrentUser() u: AuthUser, @Body() dto: ConfirmChangeDto) {
    await this.confirm(u, dto);
    return { recoveryCodes: await this.twoStep.renewRecoveryCodes(u) };
  }

  private async confirm(u: AuthUser, dto: ConfirmChangeDto): Promise<void> {
    await this.auth.confirmPassword(u.id, u.tenantId, dto.currentPassword);
    await this.twoStep.confirmCurrent(u, dto.code);
  }
}
