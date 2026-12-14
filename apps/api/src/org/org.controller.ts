import { Body, Controller, Get, Param, ParseBoolPipe, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Roles } from '../common/decorators';
import { CreateCategoryDto, CreateCostCenterDto, CreateDepartmentDto, CreateProjectDto, UpdateCategoryDto, UpdateCompanyDto, UpdateCostCenterDto, UpdateDepartmentDto, UpdateProjectDto } from './org.dto';
import { OrgService } from './org.service';

/** Reference data. Everyone in the company can read it (to fill an expense); admins change it. */
@Controller()
export class OrgController {
  constructor(private readonly org: OrgService) {}

  @Get('company')
  company(@CurrentUser() u: AuthUser) {
    return this.org.company(u.tenantId);
  }

  @Patch('company')
  @Roles(Role.ADMIN)
  updateCompany(@CurrentUser() u: AuthUser, @Body() dto: UpdateCompanyDto) {
    return this.org.updateCompany(u, dto);
  }

  @Get('departments')
  listDepartments(@CurrentUser() u: AuthUser) {
    return this.org.listDepartments(u.tenantId);
  }

  @Post('departments')
  @Roles(Role.ADMIN)
  createDepartment(@CurrentUser() u: AuthUser, @Body() dto: CreateDepartmentDto) {
    return this.org.createDepartment(u.tenantId, dto);
  }

  @Patch('departments/:id')
  @Roles(Role.ADMIN)
  updateDepartment(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDepartmentDto) {
    return this.org.updateDepartment(u.tenantId, id, dto);
  }

  @Get('cost-centers')
  listCostCenters(@CurrentUser() u: AuthUser) {
    return this.org.listCostCenters(u.tenantId);
  }

  @Post('cost-centers')
  @Roles(Role.ADMIN)
  createCostCenter(@CurrentUser() u: AuthUser, @Body() dto: CreateCostCenterDto) {
    return this.org.createCostCenter(u.tenantId, dto);
  }

  @Patch('cost-centers/:id')
  @Roles(Role.ADMIN)
  updateCostCenter(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCostCenterDto) {
    return this.org.updateCostCenter(u.tenantId, id, dto);
  }

  @Get('projects')
  listProjects(
    @CurrentUser() u: AuthUser,
    @Query('includeInactive', new ParseBoolPipe({ optional: true })) includeInactive?: boolean,
  ) {
    return this.org.listProjects(u, includeInactive ?? false);
  }

  @Post('projects')
  @Roles(Role.ADMIN)
  createProject(@CurrentUser() u: AuthUser, @Body() dto: CreateProjectDto) {
    return this.org.createProject(u.tenantId, dto);
  }

  @Patch('projects/:id')
  @Roles(Role.ADMIN)
  updateProject(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateProjectDto) {
    return this.org.updateProject(u.tenantId, id, dto);
  }

  @Get('categories')
  listCategories(
    @CurrentUser() u: AuthUser,
    @Query('includeInactive', new ParseBoolPipe({ optional: true })) includeInactive?: boolean,
  ) {
    return this.org.listCategories(u.tenantId, includeInactive ?? false);
  }

  @Post('categories')
  @Roles(Role.ADMIN)
  createCategory(@CurrentUser() u: AuthUser, @Body() dto: CreateCategoryDto) {
    return this.org.createCategory(u.tenantId, dto);
  }

  @Patch('categories/:id')
  @Roles(Role.ADMIN)
  updateCategory(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCategoryDto) {
    return this.org.updateCategory(u.tenantId, id, dto);
  }
}
