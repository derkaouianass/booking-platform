import {
  BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Query,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, isUUID } from 'class-validator';
import { normalizePhone } from '../../shared/phone.js';
import { AuthGuard, CurrentUser } from '../identity/auth.guard.js';
import type { AuthUser } from '../identity/identity.service.js';
import { BusinessService } from '../business/business.service.js';
import { BookingService } from './booking.service.js';

class CreateBookingDto {
  @IsUUID() serviceId: string;
  @IsOptional() @IsUUID() staffId?: string;
  @IsString() @IsNotEmpty() startsAt: string; // absolute ISO-8601, e.g. 2026-12-10T09:00:00Z
  @IsOptional() @IsString() @MaxLength(120) customerName?: string;
}

/**
 * Customer side. No account needed: the customer proves the phone number with
 * an OTP (POST /auth/otp/verify) and sends the returned token as Bearer.
 */
@Controller('public')
@UseGuards(AuthGuard)
export class PublicBookingController {
  constructor(private readonly bookings: BookingService, private readonly business: BusinessService) {}

  @Post('tenants/:slug/bookings')
  async create(@CurrentUser() u: AuthUser, @Param('slug') slug: string, @Body() dto: CreateBookingDto) {
    const tenant = await this.business.getTenantBySlug(slug);
    return this.bookings.create({ tenant, ...dto, customerPhone: u.phone });
  }

  @Post('bookings/:id/cancel') @HttpCode(200)
  cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.bookings.cancel(id, { customerPhone: u.phone });
  }
}

class OwnerCreateBookingDto {
  @IsUUID() serviceId: string;
  @IsOptional() @IsUUID() staffId?: string;
  @IsString() @IsNotEmpty() startsAt: string;
  @IsString() @IsNotEmpty() @MaxLength(30) customerPhone: string;
  @IsOptional() @IsString() @MaxLength(120) customerName?: string;
}

class RescheduleDto {
  @IsString() @IsNotEmpty() startsAt: string;
  @IsOptional() @IsUUID() staffId?: string;
}

class SetStatusDto {
  @IsIn(['completed', 'no_show', 'confirmed']) status: 'completed' | 'no_show' | 'confirmed';
}

/**
 * Dashboard calendar. The owner sees and manages every booking; a staff member
 * only their own.
 */
@Controller('tenants/:tenantId')
@UseGuards(AuthGuard)
export class TenantBookingController {
  constructor(private readonly bookings: BookingService, private readonly business: BusinessService) {}

  private async scoped(u: AuthUser, tenantId: string, bookingId?: string) {
    const access = await this.business.access(u.userId, tenantId);
    if (bookingId && access.role === 'staff') {
      const b = await this.bookings.get(bookingId);
      if (b.tenantId !== tenantId || b.staffId !== access.staffId) throw new NotFoundException('الحجز غير موجود');
    }
    return access;
  }

  @Get('bookings')
  async list(
    @CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Query('from') from: string, @Query('to') to: string, @Query('staffId') staffId?: string,
  ) {
    const access = await this.scoped(u, tenantId);
    const f = new Date(from), t = new Date(to);
    if (isNaN(+f) || isNaN(+t) || f >= t) throw new BadRequestException('from/to غير صالحين');
    if (+t - +f > 62 * 86_400_000) throw new BadRequestException('الفترة طويلة جدا (62 يوما كحد أقصى)');
    if (staffId && !isUUID(staffId)) throw new BadRequestException('staffId غير صالح');
    return this.bookings.listForTenant(tenantId, f, t, access.role === 'staff' ? access.staffId! : staffId || undefined);
  }

  /** Booking added by the shop (phone call, walk-in). Same rules as an online booking. */
  @Post('bookings')
  async create(@CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string, @Body() dto: OwnerCreateBookingDto) {
    const access = await this.scoped(u, tenantId);
    const tenant = await this.business.getTenant(tenantId);
    return this.bookings.create({
      tenant, serviceId: dto.serviceId, startsAt: dto.startsAt, customerName: dto.customerName,
      staffId: access.role === 'staff' ? access.staffId! : dto.staffId,
      customerPhone: normalizePhone(dto.customerPhone), source: 'business',
    });
  }

  @Post('bookings/:id/cancel') @HttpCode(200)
  async cancel(@CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.scoped(u, tenantId, id);
    return this.bookings.cancel(id, { tenantId });
  }

  @Post('bookings/:id/reschedule') @HttpCode(200)
  async reschedule(
    @CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('id', ParseUUIDPipe) id: string, @Body() dto: RescheduleDto,
  ) {
    const access = await this.scoped(u, tenantId, id);
    if (access.role === 'staff' && dto.staffId && dto.staffId !== access.staffId) throw new ForbiddenException('غير مسموح');
    return this.bookings.reschedule(tenantId, id, dto);
  }

  @Post('bookings/:id/status') @HttpCode(200)
  async status(
    @CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetStatusDto,
  ) {
    await this.scoped(u, tenantId, id);
    return this.bookings.setStatus(tenantId, id, dto.status);
  }

  /** Customers list (owner only): GET /tenants/:id/customers?q=0612 */
  @Get('customers')
  async customers(@CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string, @Query('q') q?: string) {
    await this.business.assertOwner(u.userId, tenantId);
    return this.bookings.customers(tenantId, String(q ?? '').slice(0, 60));
  }

  @Get('customers/:phone/bookings')
  async customerBookings(@CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string, @Param('phone') phone: string) {
    await this.business.assertOwner(u.userId, tenantId);
    return this.bookings.customerBookings(tenantId, normalizePhone(phone));
  }
}
