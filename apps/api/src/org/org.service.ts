import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateDepartmentDto, CreateProjectDto, UpdateDepartmentDto, UpdateProjectDto } from './org.dto';

@Injectable()
export class OrgService {
  constructor(private readonly prisma: PrismaService) {}

  listDepartments(tenantId: string) {
    return this.prisma.department.findMany({ where: { tenantId }, orderBy: { name: 'asc' } });
  }

  createDepartment(tenantId: string, dto: CreateDepartmentDto) {
    return this.unique(() => this.prisma.department.create({ data: { ...dto, tenantId } }));
  }

  async updateDepartment(tenantId: string, id: string, dto: UpdateDepartmentDto) {
    await this.exists(this.prisma.department.findFirst({ where: { id, tenantId } }), 'Department');
    return this.unique(() => this.prisma.department.update({ where: { id }, data: dto }));
  }

  listProjects(tenantId: string, includeInactive: boolean) {
    return this.prisma.project.findMany({
      where: { tenantId, ...(includeInactive ? {} : { active: true }) },
      orderBy: { code: 'asc' },
    });
  }

  createProject(tenantId: string, dto: CreateProjectDto) {
    return this.unique(() => this.prisma.project.create({ data: { ...dto, tenantId } }));
  }

  async updateProject(tenantId: string, id: string, dto: UpdateProjectDto) {
    await this.exists(this.prisma.project.findFirst({ where: { id, tenantId } }), 'Project');
    return this.unique(() => this.prisma.project.update({ where: { id }, data: dto }));
  }

  listCategories(tenantId: string) {
    return this.prisma.expenseCategory.findMany({
      where: { tenantId, active: true },
      orderBy: { name: 'asc' },
      select: { id: true, code: true, name: true, receiptRequiredAbove: true },
    });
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
