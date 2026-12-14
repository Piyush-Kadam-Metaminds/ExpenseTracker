import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Role, UserStatus } from '@prisma/client';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { setRequestActor, setRequestTenant } from '../prisma/tenant-context';
import { AuthUser, issuedBefore, JwtPayload, SESSION_COOKIE } from './auth-user';
import { IS_PUBLIC, ROLES } from './decorators';
import { RECOVERED_MINUTES } from './security';
import { stepFor } from './two-step';

/**
 * Global guard: verifies the session (httpOnly cookie for the web app, Bearer token for other clients),
 * reloads the user so deactivation and role changes apply at once, then checks @Roles.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) {
      return true;
    }

    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const token = this.extractToken(req);
    if (!token) {
      throw new UnauthorizedException('Not signed in');
    }

    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token);
    } catch {
      throw new UnauthorizedException('Session expired or invalid');
    }

    // From here on, row-level security limits every query to the session's tenant.
    setRequestTenant(payload.tid);
    const user = await this.prisma.user.findFirst({
      where: { id: payload.sub, tenantId: payload.tid },
      select: { id: true, tenantId: true, roles: true, name: true, email: true, status: true, passwordChangedAt: true, twoStep: { select: { appSecret: true, changedAt: true } } },
    });
    if (!user || user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException('Account is not active');
    }
    // A password change or reset ends every session issued before it.
    if (issuedBefore(payload, user.passwordChangedAt)) {
      throw new UnauthorizedException('Your password was changed. Sign in again.');
    }
    // Also for someone who became an admin or joined finance while signed in with a password alone.
    if (issuedBefore(payload, user.twoStep?.changedAt) || (stepFor(user) && !payload.mfa)) {
      throw new UnauthorizedException('The way you sign in has changed. Sign in again.');
    }
    setRequestActor(user.id);
    req.user = { id: user.id, tenantId: user.tenantId, roles: user.roles, name: user.name, email: user.email, secondStep: payload.mfa === true, recovered: payload.rec === true && !issuedBefore(payload, new Date(Date.now() - RECOVERED_MINUTES * 60_000)) };

    const required = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, targets);
    if (required?.length && !required.some((r) => user.roles.includes(r))) {
      throw new ForbiddenException('You do not have permission for this action');
    }
    return true;
  }

  private extractToken(req: Request): string | undefined {
    const cookies = req.cookies as Record<string, string> | undefined;
    const fromCookie = cookies?.[SESSION_COOKIE];
    if (fromCookie) return fromCookie;
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) return header.slice(7);
    return undefined;
  }
}
