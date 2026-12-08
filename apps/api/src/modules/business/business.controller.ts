import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { AuthGuard, CurrentUser } from '../identity/auth.guard.js';
import type { AuthUser } from '../identity/identity.service.js';
import { CreateServiceDto, CreateStaffDto, CreateTenantDto, CreateTimeOffDto, SetWorkingHoursDto } from './business.dto.js';
import { BusinessService } from './business.service.js';

/** Public data for the booking page: app.com/<slug>. */
@Controller('public/tenants')
export class PublicBusinessController {
  constructor(private readonly business: BusinessService) {}

  @Get(':slug')
  async page(@Param('slug') slug: string) {
    const tenant = await this.business.getTenantBySlug(slug);
    const [services, staff] = await Promise.all([
      this.business.listServices(tenant.id),
      this.business.listStaff(tenant.id),
    ]);
    return { tenant, services, staff: staff.map(({ id, displayName, serviceIds }) => ({ id, displayName, serviceIds })) };
  }
}

/** Owner dashboard management endpoints. */
@Controller('tenants')
@UseGuards(AuthGuard)
export class BusinessController {
  constructor(private readonly business: BusinessService) {}

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateTenantDto) {
    return this.business.createTenant(user.userId, dto);
  }

  @Post(':tenantId/services')
  async createService(@CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string, @Body() dto: CreateServiceDto) {
    await this.business.assertOwner(u.userId, tenantId);
    return this.business.createService(tenantId, dto);
  }

  @Get(':tenantId/services')
  async services(@CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string) {
    await this.business.assertOwner(u.userId, tenantId);
    return this.business.listServices(tenantId, false);
  }

  @Post(':tenantId/staff')
  async createStaff(@CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string, @Body() dto: CreateStaffDto) {
    await this.business.assertOwner(u.userId, tenantId);
    return this.business.createStaff(tenantId, dto);
  }

  @Put(':tenantId/staff/:staffId/working-hours') @HttpCode(204)
  async setHours(
    @CurrentUser() u: AuthUser,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('staffId', ParseUUIDPipe) staffId: string,
    @Body() dto: SetWorkingHoursDto,
  ) {
    await this.business.assertOwner(u.userId, tenantId);
    await this.business.setWorkingHours(tenantId, staffId, dto.entries);
  }

  @Post(':tenantId/staff/:staffId/time-off')
  async timeOff(
    @CurrentUser() u: AuthUser,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('staffId', ParseUUIDPipe) staffId: string,
    @Body() dto: CreateTimeOffDto,
  ) {
    await this.business.assertOwner(u.userId, tenantId);
    return this.business.addTimeOff(tenantId, staffId, dto);
  }
}
