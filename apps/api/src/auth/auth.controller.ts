import { Body, Controller, Get, HttpCode, Inject, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AuthUser, SESSION_COOKIE } from '../common/auth-user';
import { CurrentUser, Public } from '../common/decorators';
import { APP_ENV, AppEnv } from '../config/env';
import { AcceptInviteDto, ChangePasswordDto, ForgotPasswordDto, LoginDto, RegisterCompanyDto, ResetPasswordDto } from './auth.dto';
import { AuthService, SessionResult } from './auth.service';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  @Public()
  @Post('register-company')
  async register(@Body() dto: RegisterCompanyDto, @Res({ passthrough: true }) res: Response) {
    return this.startSession(await this.auth.registerCompany(dto), res);
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    return this.startSession(await this.auth.login(dto), res);
  }

  @Public()
  @Post('accept-invite')
  @HttpCode(200)
  async acceptInvite(@Body() dto: AcceptInviteDto, @Res({ passthrough: true }) res: Response) {
    return this.startSession(await this.auth.acceptInvite(dto), res);
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  logout(@Res({ passthrough: true }) res: Response): void {
    res.clearCookie(SESSION_COOKIE, this.cookieOptions());
  }

  /** Always 202 with the same answer, whether or not the email has an account. */
  @Public()
  @Post('forgot-password')
  @HttpCode(202)
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    await this.auth.forgotPassword(dto);
    return { message: 'If that email has an account, a reset link is on its way.' };
  }

  @Public()
  @Post('reset-password')
  @HttpCode(204)
  async resetPassword(@Body() dto: ResetPasswordDto): Promise<void> {
    await this.auth.resetPassword(dto);
  }

  @Post('change-password')
  @HttpCode(200)
  async changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto, @Res({ passthrough: true }) res: Response) {
    return this.startSession(await this.auth.changePassword(user.id, user.tenantId, dto), res);
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id, user.tenantId);
  }

  private startSession(result: SessionResult, res: Response) {
    res.cookie(SESSION_COOKIE, result.token, this.cookieOptions());
    return { userId: result.userId };
  }

  // Strict same-site, httpOnly cookie: the browser never exposes the token to scripts
  // and never sends it on cross-site requests, which also blocks CSRF.
  private cookieOptions() {
    return { httpOnly: true, sameSite: 'strict' as const, secure: this.env.isProduction, path: '/' };
  }
}
