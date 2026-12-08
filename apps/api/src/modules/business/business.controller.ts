import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put,
  Query, UseGuards,
} from '@nestjs/common';
import { AuthGuard, CurrentUser } from '../identity/auth.guard.js';
import type { AuthUser } from '../identity/identity.service.js';
import {
  CreateServiceDto, CreateStaffDto, CreateTenantDto, CreateTimeOffDto, SetWorkingHoursDto, UpdateServiceDto,
  UpdateStaffDto, UpdateTenantDto,
} from './business.dto.js';
import { BusinessService } from './business.service.js';
import { limitsOf } from './plans.js';

/** Public data for the booking page: app.com/<slug>. */
@Controller('public')
export class PublicBusinessController {
  constructor(private readonly business: BusinessService) {}

  /** Signup form: GET /public/slug-status?slug=salon-amine */
  @Get('slug-status')
  slugStatus(@Query('slug') slug: string) {
    return this.business.slugStatus(String(slug ?? '').trim().toLowerCase());
  }

  @Get('tenants/:slug')
  async page(@Param('slug') slug: string) {
    const tenant = await this.business.getTenantBySlug(slug);
    const [services, staff] = await Promise.all([
      this.business.listServices(tenant.id),
      this.business.listStaff(tenant.id),
    ]);
    return {
      tenant: { ...tenant, showBranding: limitsOf(tenant.plan).showBranding },
      services,
      staff: staff.map(({ id, displayName, serviceIds }) => ({ id, displayName, serviceIds })),
    };
  }
}

/** Dashboard: who am I, and which shops can I open. */
@Controller('me')
@UseGuards(AuthGuard)
export class MeController {
  constructor(private readonly business: BusinessService) {}

  @Get()
  async me(@CurrentUser() user: AuthUser) {
    return { user, shops: await this.business.myShops(user.userId) };
  }
}

/** Owner dashboard management endpoints. Staff members can read, only the owner can change. */
@Controller('tenants')
@UseGuards(AuthGuard)
export class BusinessController {
  constructor(private readonly business: BusinessService) {}

  /** Self-signup: the current user becomes the owner. */
  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateTenantDto) {
    return this.business.createTenant(user.userId, dto);
  }

  /** Shop, my role in it, plan limits and usage. */
  @Get(':tenantId')
  async get(@CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string) {
    const access = await this.business.access(u.userId, tenantId);
    const tenant = await this.business.getTenant(tenantId);
    return { tenant, role: access.role, staffId: access.staffId, plan: await this.business.planUsage(tenant) };
  }

  @Patch(':tenantId')
  async update(@CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string, @Body() dto: UpdateTenantDto) {
    await this.business.assertOwner(u.userId, tenantId);
    return this.business.updateTenant(tenantId, dto);
  }

  // ---------- services ----------

  @Post(':tenantId/services')
  async createService(@CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string, @Body() dto: CreateServiceDto) {
    await this.business.assertOwner(u.userId, tenantId);
    return this.business.createService(tenantId, dto);
  }

  @Get(':tenantId/services')
  async services(@CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string) {
    await this.business.access(u.userId, tenantId);
    return this.business.listServices(tenantId, false);
  }

  @Patch(':tenantId/services/:serviceId')
  async updateService(
    @CurrentUser() u: AuthUser,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('serviceId', ParseUUIDPipe) serviceId: string,
    @Body() dto: UpdateServiceDto,
  ) {
    await this.business.assertOwner(u.userId, tenantId);
    return this.business.updateService(tenantId, serviceId, dto);
  }

  // ---------- staff ----------

  @Get(':tenantId/staff')
  async staff(@CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string) {
    const access = await this.business.access(u.userId, tenantId);
    return this.business.listStaffDetailed(tenantId, access.role === 'owner');
  }

  @Post(':tenantId/staff')
  async createStaff(@CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string, @Body() dto: CreateStaffDto) {
    await this.business.assertOwner(u.userId, tenantId);
    return this.business.createStaff(tenantId, dto);
  }

  @Patch(':tenantId/staff/:staffId')
  async updateStaff(
    @CurrentUser() u: AuthUser,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('staffId', ParseUUIDPipe) staffId: string,
    @Body() dto: UpdateStaffDto,
  ) {
    await this.business.assertOwner(u.userId, tenantId);
    return this.business.updateStaff(tenantId, staffId, dto);
  }

  @Get(':tenantId/staff/:staffId/working-hours')
  async getHours(
    @CurrentUser() u: AuthUser,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('staffId', ParseUUIDPipe) staffId: string,
  ) {
    await this.business.access(u.userId, tenantId);
    await this.business.getStaff(tenantId, staffId);
    return this.business.getWorkingHours(staffId);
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

  // ---------- time off ----------

  /** Upcoming and current time off (everything that ends after `from`, default now). */
  @Get(':tenantId/time-off')
  async listTimeOff(
    @CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Query('from') from?: string, @Query('staffId') staffId?: string,
  ) {
    const access = await this.business.access(u.userId, tenantId);
    const f = from ? new Date(from) : new Date();
    if (isNaN(+f)) throw new BadRequestException('from غير صالح');
    const only = access.role === 'staff' ? access.staffId! : staffId || undefined;
    return this.business.listTimeOff(tenantId, f, only);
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

  @Delete(':tenantId/time-off/:timeOffId') @HttpCode(204)
  async deleteTimeOff(
    @CurrentUser() u: AuthUser,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('timeOffId', ParseUUIDPipe) timeOffId: string,
  ) {
    await this.business.assertOwner(u.userId, tenantId);
    await this.business.deleteTimeOff(tenantId, timeOffId);
  }
}
