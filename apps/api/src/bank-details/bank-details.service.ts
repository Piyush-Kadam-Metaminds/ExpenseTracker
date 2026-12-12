import { Injectable } from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { AuthUser } from '../common/auth-user';
import { ownedBy, Vault } from '../common/vault';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SaveBankDetailsDto } from './bank-details.dto';

/** What is sealed in `BankAccount.sealed`. */
export interface BankDetails {
  holderName: string;
  accountNumber: string;
  ifsc: string;
}

/** Only ever the signed-in person's own details; nobody can read or set someone else's here. */
@Injectable()
export class BankDetailsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly vault: Vault,
    private readonly notifications: NotificationsService,
  ) {}

  async get(actor: AuthUser) {
    const row = await this.prisma.bankAccount.findFirst({ where: { userId: actor.id, tenantId: actor.tenantId } });
    const details = row && this.vault.open<BankDetails>(ownedBy.person(actor.tenantId, actor.id), row.sealed);
    if (!row || !details) return { account: null };
    return {
      // Never the full number: even its owner only needs enough to recognise it.
      account: { holderName: details.holderName, ending: details.accountNumber.slice(-4), ifsc: details.ifsc, updatedAt: row.updatedAt },
    };
  }

  async save(actor: AuthUser, dto: SaveBankDetailsDto) {
    await this.auth.confirmPassword(actor.id, actor.tenantId, dto.currentPassword);
    const details: BankDetails = { holderName: dto.holderName, accountNumber: dto.accountNumber, ifsc: dto.ifsc };
    const sealed = this.vault.seal(ownedBy.person(actor.tenantId, actor.id), details);
    await this.prisma.bankAccount.upsert({
      where: { userId: actor.id, tenantId: actor.tenantId },
      create: { tenantId: actor.tenantId, userId: actor.id, sealed },
      update: { sealed },
    });
    await this.notifications.bankDetailsChanged(actor, `Reimbursements will go to the account ending ${dto.accountNumber.slice(-4)}.`);
    return this.get(actor);
  }

  async remove(actor: AuthUser) {
    const { count } = await this.prisma.bankAccount.deleteMany({ where: { userId: actor.id, tenantId: actor.tenantId } });
    if (count > 0) await this.notifications.bankDetailsChanged(actor, 'They were removed, so finance cannot include you in a bank payment file.');
  }
}
