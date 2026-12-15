import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthUser, STEP_COOKIE } from '../common/auth-user';
import { CurrentUser, Public } from '../common/decorators';
import { APP_ENV, AppEnv } from '../config/env';
import { AcceptInviteDto, ChangePasswordDto, CodeDto, ForgotPasswordDto, LoginDto, RegisterCompanyDto, ResetPasswordDto } from './auth.dto';
import { AuthService, SignIn } from './auth.service';
import { clearCookies, setSession, setStep } from './cookies';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  @Public()
  @Post('register-company')
  async register(@Body() dto: RegisterCompanyDto, @Res({ passthrough: true }) res: Response) {
    return this.enter(await this.auth.registerCompany(dto), res);
  }

  @Public()
  @Get('registration')
  async registration() {
    return { open: await this.auth.registrationOpen() };
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    return this.enter(await this.auth.login(dto), res);
  }

  /** Which code the page must ask for, after the right password. */
  @Public()
  @Get('step')
  step(@Req() req: Request) {
    return this.auth.pendingStep(stepToken(req));
  }

  @Public()
  @Post('step')
  @HttpCode(200)
  async finishStep(@Req() req: Request, @Body() dto: CodeDto, @Res({ passthrough: true }) res: Response) {
    return this.enter(await this.auth.finishStep(stepToken(req), dto.code), res);
  }

  @Public()
  @Post('step/resend')
  @HttpCode(204)
  resendCode(@Req() req: Request): Promise<void> {
    return this.auth.resendCode(stepToken(req));
  }

  @Public()
  @Post('accept-invite')
  @HttpCode(200)
  async acceptInvite(@Body() dto: AcceptInviteDto, @Res({ passthrough: true }) res: Response) {
    return this.enter(await this.auth.acceptInvite(dto), res);
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  logout(@Res({ passthrough: true }) res: Response): void {
    clearCookies(res, this.env);
  }

  /** Always 202 with the same answer, whether or not the email has an account. */
  @Public()
  @Post('forgot-password')
  @HttpCode(202)
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    this.auth.forgotPassword(dto);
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
    return this.enter(await this.auth.changePassword(user, dto), res);
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id, user.tenantId);
  }

  /** Starts the session, or asks for the second step first. */
  private enter(result: SignIn, res: Response) {
    if (result.step) {
      setStep(res, result.token, this.env);
      return { userId: result.userId, step: result.step };
    }
    setSession(res, result.token, this.env);
    return { userId: result.userId };
  }
}

const stepToken = (req: Request) => (req.cookies as Record<string, string> | undefined)?.[STEP_COOKIE];
