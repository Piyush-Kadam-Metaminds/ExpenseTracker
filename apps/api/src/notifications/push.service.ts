import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, PushDevice } from '@prisma/client';
import * as webpush from 'web-push';
import { AuthUser } from '../common/auth-user';
import { APPROVAL_LINK_DAYS } from '../common/security';
import { APP_ENV, AppEnv } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { asTenant } from '../prisma/tenant-context';
import { deviceLabel } from './push-devices';
import { AddDeviceDto } from './push.dto';

/** What the service worker (apps/web/public/sw.js) receives. Encrypted on the way; the push service cannot read it. */
export interface PushMessage {
  title: string;
  body: string;
  /** Page to open, as a path of the web app. */
  url: string;
  /** A later notification with the same tag replaces the earlier one. */
  tag?: string;
  /** Lets the notification's Approve button approve this claim. */
  approve?: string;
}

const MAX_DEVICES = 10;
const AT_ONCE = 10;
const TIMEOUT_MS = 10_000;
/** When push services cannot be reached, later messages are dropped rather than kept in memory. */
const MAX_WAITING = 5_000;

/**
 * Sends notifications to the browsers people turned them on in. Like mail, it never fails or
 * delays the request that caused it. In tests (PUSH_TRANSPORT=memory) messages are kept in `sent`.
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  private readonly queue: (() => Promise<void>)[] = [];
  private active = 0;
  readonly sent: { endpoint: string; message: PushMessage }[] = [];

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  /** Null when this installation has no push keys. */
  async settings(actor: AuthUser) {
    const devices = await this.prisma.pushDevice.findMany({
      where: { tenantId: actor.tenantId, userId: actor.id },
      orderBy: { createdAt: 'desc' },
      select: { id: true, label: true, endpoint: true, createdAt: true },
    });
    return { publicKey: this.env.push?.publicKey ?? null, devices };
  }

  async addDevice(actor: AuthUser, dto: AddDeviceDto, userAgent: string | undefined) {
    if (!this.env.push) throw new ConflictException('Notifications on devices are not set up here');
    const { tenantId, id: userId } = actor;
    try {
      return await this.prisma.$transaction(async (tx) => {
        // The same browser asking again, perhaps for a colleague who signed in on it.
        await tx.pushDevice.deleteMany({ where: { tenantId, endpoint: dto.endpoint } });
        const device = await tx.pushDevice.create({
          data: { tenantId, userId, endpoint: dto.endpoint, p256dh: dto.keys.p256dh, auth: dto.keys.auth, label: deviceLabel(userAgent) },
          select: { id: true, label: true, endpoint: true, createdAt: true },
        });
        const old = await tx.pushDevice.findMany({ where: { tenantId, userId }, orderBy: { createdAt: 'desc' }, skip: MAX_DEVICES, select: { id: true } });
        await tx.pushDevice.deleteMany({ where: { tenantId, id: { in: old.map((d) => d.id) } } });
        return device;
      });
    } catch (e) {
      // Known to another company: the browser must ask its push service for a new address.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('Please try turning notifications on again');
      throw e;
    }
  }

  async removeDevice(actor: AuthUser, id: string) {
    const res = await this.prisma.pushDevice.deleteMany({ where: { id, tenantId: actor.tenantId, userId: actor.id } });
    if (res.count === 0) throw new NotFoundException('Device not found');
  }

  async devicesOf(tenantId: string, userId: string): Promise<PushDevice[]> {
    if (!this.env.push) return [];
    return this.prisma.pushDevice.findMany({ where: { tenantId, userId } });
  }

  /** Returns at once; delivery happens in the background. */
  send(device: PushDevice, message: PushMessage): void {
    const { push } = this.env;
    if (!push) return;
    if (push.transport === 'memory') {
      this.sent.push({ endpoint: device.endpoint, message });
      return;
    }
    const payload = JSON.stringify(message);
    if (this.queue.length >= MAX_WAITING) {
      this.logger.warn(`Push to device ${device.id} dropped: ${MAX_WAITING} are already waiting`);
      return;
    }
    this.queue.push(() => this.deliver(device, payload, message.approve !== undefined));
    this.drain();
  }

  private drain() {
    while (this.active < AT_ONCE) {
      const job = this.queue.shift();
      if (!job) return;
      this.active++;
      void job().finally(() => {
        this.active--;
        this.drain();
      });
    }
  }

  private async deliver(device: PushDevice, payload: string, urgent: boolean): Promise<void> {
    const { publicKey, privateKey, subject } = this.env.push!;
    try {
      await webpush.sendNotification({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, payload, {
        vapidDetails: { subject, publicKey, privateKey },
        TTL: APPROVAL_LINK_DAYS * 86_400,
        urgency: urgent ? 'high' : 'normal',
        timeout: TIMEOUT_MS,
      });
    } catch (e) {
      const status = e instanceof webpush.WebPushError ? e.statusCode : undefined;
      if (status === 404 || status === 410) {
        // The browser turned notifications off or forgot about us.
        await asTenant(device.tenantId, () => this.prisma.pushDevice.deleteMany({ where: { id: device.id, tenantId: device.tenantId } })).catch((err: unknown) =>
          this.logger.error(`Could not remove push device ${device.id}: ${String(err)}`),
        );
        return;
      }
      // Not the endpoint: whoever holds it could send to the device.
      this.logger.warn(`Push to device ${device.id} failed: ${status ?? (e instanceof Error ? e.message : 'unknown error')}`);
    }
  }
}
