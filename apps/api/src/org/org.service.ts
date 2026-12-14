import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, UserStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateDepartmentDto, CreateProjectDto, UpdateCategoryDto, UpdateCompanyDto, UpdateDepartmentDto, UpdateProjectDto } from './org.dto';

const COMPANY_SELECT = { id: true, name: true, approvalSlaHours: true, emailApprovals: true, gstin: true } satisfies Prisma.TenantSelect;
const CATEGORY_SELECT = { id: true, code: true, name: true, receiptRequiredAbove: true, gstCredit: true } satisfies Prisma.ExpenseCategorySelect;

@Injectable()
export class OrgService {
  constructor(private readonly prisma: PrismaService) {}

  company(tenantId: string) {
    return this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: COMPANY_SELECT });
  }

  updateCompany(tenantId: string, dto: UpdateCompanyDto) {
    return this.prisma.$transaction(async (tx) => {
      // Off means off for good: turning it on again must not bring back links already sent.
      if (dto.emailApprovals === false) await tx.approvalLink.deleteMany({ where: { tenantId } });
      return tx.tenant.update({
        where: { id: tenantId },
        data: { approvalSlaHours: dto.approvalSlaHours, emailApprovals: dto.emailApprovals, gstin: dto.gstin },
        select: COMPANY_SELECT,
      });
    });
  }

  listDepartments(tenantId: string) {
    return this.prisma.department.findMany({
      where: { tenantId },
      orderBy: { name: 'asc' },
      include: { head: { select: { id: true, name: true } } },
    });
  }

  createDepartment(tenantId: string, dto: CreateDepartmentDto) {
    return this.unique(() => this.prisma.department.create({ data: { ...dto, tenantId } }));
  }

  async updateDepartment(tenantId: string, id: string, dto: UpdateDepartmentDto) {
    await this.exists(this.prisma.department.findFirst({ where: { id, tenantId } }), 'Department');
    if (dto.headId) await this.assertActivePerson(tenantId, dto.headId);
    return this.unique(() => this.prisma.department.update({ where: { id }, data: dto }));
  }

  listProjects(tenantId: string, includeInactive: boolean) {
    return this.prisma.project.findMany({
      where: { tenantId, ...(includeInactive ? {} : { active: true }) },
      orderBy: { code: 'asc' },
      include: { manager: { select: { id: true, name: true } } },
    });
  }

  createProject(tenantId: string, dto: CreateProjectDto) {
    return this.unique(() => this.prisma.project.create({ data: { ...dto, tenantId } }));
  }

  async updateProject(tenantId: string, id: string, dto: UpdateProjectDto) {
    await this.exists(this.prisma.project.findFirst({ where: { id, tenantId } }), 'Project');
    if (dto.managerId) await this.assertActivePerson(tenantId, dto.managerId);
    return this.unique(() => this.prisma.project.update({ where: { id }, data: dto }));
  }

  listCategories(tenantId: string) {
    return this.prisma.expenseCategory.findMany({
      where: { tenantId, active: true },
      orderBy: { name: 'asc' },
      select: CATEGORY_SELECT,
    });
  }

  async updateCategory(tenantId: string, id: string, dto: UpdateCategoryDto) {
    await this.exists(this.prisma.expenseCategory.findFirst({ where: { id, tenantId } }), 'Category');
    return this.prisma.expenseCategory.update({ where: { id }, data: { gstCredit: dto.gstCredit }, select: CATEGORY_SELECT });
  }

  private async assertActivePerson(tenantId: string, userId: string) {
    const user = await this.prisma.user.findFirst({ where: { id: userId, tenantId } });
    if (!user || user.status !== UserStatus.ACTIVE) throw new BadRequestException('Choose an active person from your company');
  }

  private async exists<T>(query: Promise<T | null>, label: string): Promise<T> {
    const row = await query;
    if (!row) throw new NotFoundException(`${label} not found`);
    return row;
  }

  private async unique<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('That code is already in use');
      }
      throw e;
    }
  }
}
