import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma, Role, UserStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuthUser } from '../common/auth-user';
import { newToken } from '../common/security';
import { serializable } from '../common/serializable';
import { assertStillAdmin } from '../common/still-admin';
import { PrismaService } from '../prisma/prisma.service';
import { ImportPlan, ImportRow, MAX_IMPORT, planImport } from './people-import';
import { FileRow, readTable, UnreadableFile } from './table-file';
import { UsersService } from './users.service';

/** A full file takes about two seconds on a laptop; a slow connection to the database needs longer. */
const IMPORT_TIMEOUT_MS = 20_000;

@Injectable()
export class PeopleImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
  ) {}

  async check(actor: AuthUser, file: Express.Multer.File | undefined): Promise<ImportPlan> {
    return this.plan(this.prisma, actor, await this.read(file));
  }

  /** Adds everyone in the file who is not here yet and invites them, or nobody when any row has a problem. */
  async run(actor: AuthUser, file: Express.Multer.File | undefined, checked: string) {
    const table = await this.read(file);
    const result = await serializable(
      this.prisma,
      async (tx) => {
        await assertStillAdmin(tx, actor);
        return this.save(tx, actor, await this.plan(tx, actor, table), checked);
      },
      IMPORT_TIMEOUT_MS,
    );
    await this.users.sendInvites(actor, result.invites, { bulk: true });
    return { added: result.invites.length, notAdded: result.notAdded, withoutManager: result.withoutManager };
  }

  private async read(file: Express.Multer.File | undefined): Promise<FileRow[]> {
    if (!file) throw new BadRequestException('Attach a file in the "file" field');
    return this.readable(() => readTable(file.buffer, MAX_IMPORT + 1));
  }

  private plan(db: Pick<Prisma.TransactionClient, 'user' | 'department' | 'costCenter' | 'project'>, actor: AuthUser, table: FileRow[]): Promise<ImportPlan> {
    const { tenantId } = actor;
    const thing = { id: true, name: true, code: true, active: true } as const;
    return this.readable(async () =>
      planImport(
        table,
        await db.user.findMany({ where: { tenantId }, select: { id: true, name: true, email: true, employeeCode: true, status: true, roles: true } }),
        {
          departments: await db.department.findMany({ where: { tenantId }, select: { id: true, name: true, code: true } }),
          costCenters: await db.costCenter.findMany({ where: { tenantId }, select: thing }),
          projects: await db.project.findMany({ where: { tenantId }, select: thing }),
        },
      ),
    );
  }

  private async readable<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      throw e instanceof UnreadableFile ? new BadRequestException(e.message) : e;
    }
  }

  private async save(tx: Prisma.TransactionClient, actor: AuthUser, plan: ImportPlan, checked: string) {
    if (plan.checked !== checked) {
      throw new ConflictException('The file, or someone or something it names, changed since you checked it. Nobody was added. Check the file again.');
    }
    if (plan.rows.some((r) => r.state === 'PROBLEM')) throw new BadRequestException('Nobody was added: the file still has problems.');
    const rows = plan.rows.filter((r) => r.state === 'ADD');
    if (rows.length === 0) throw new BadRequestException('Everyone in the file is already here.');

    const { tenantId } = actor;
    const people = rows.map((row) => ({ row, id: randomUUID(), invite: newToken() }));
    // An email can belong to an account in another company, which this one cannot see. The database
    // leaves those out, and the admin is told, as when inviting one person.
    await tx.user.createMany({
      data: people.map(({ row, id, invite }) => ({
        id,
        tenantId,
        name: row.name,
        email: row.email,
        roles: row.roles,
        employeeCode: row.employeeCode,
        designation: row.designation,
        grade: row.grade,
        departmentId: row.department?.id,
        phone: row.phone,
        costCenterId: row.costCenter?.id,
        status: UserStatus.INVITED,
        inviteTokenHash: invite.hash,
        inviteExpiresAt: this.users.inviteExpiry(),
      })),
      skipDuplicates: true,
    });
    const created = await tx.user.findMany({ where: { tenantId, id: { in: people.map((p) => p.id) } }, select: { id: true } });
    const createdIds = new Set(created.map((p) => p.id));
    const added = people.filter((p) => createdIds.has(p.id));

    await tx.projectMember.createMany({ data: added.flatMap(({ row, id }) => row.projects.map((p) => ({ tenantId, userId: id, projectId: p.id }))) });

    // Managers come after everyone is in, because a manager can be anywhere in the same file.
    const newIds = new Map(added.map((p) => [p.row.email, p.id]));
    const teams = new Map<string, string[]>();
    const withoutManager: ReturnType<typeof brief>[] = [];
    for (const { row, id } of added) {
      if (!row.manager) continue;
      const managerId = row.manager.id ?? newIds.get(row.manager.email);
      if (managerId) teams.set(managerId, [...(teams.get(managerId) ?? []), id]);
      else withoutManager.push(brief(row));
    }
    for (const [managerId, team] of teams) {
      await tx.user.updateMany({ where: { tenantId, id: { in: team } }, data: { managerId } });
    }
    await tx.user.updateMany({
      where: { tenantId, id: { in: [...teams.keys()] }, NOT: { roles: { has: Role.MANAGER } } },
      data: { roles: { push: Role.MANAGER } },
    });
    return {
      invites: added.map(({ row, invite }) => ({ email: row.email, name: row.name, token: invite.token })),
      notAdded: people.filter((p) => !createdIds.has(p.id)).map((p) => brief(p.row)),
      withoutManager,
    };
  }
}

const brief = ({ row, name, email }: ImportRow) => ({ row, name, email });
