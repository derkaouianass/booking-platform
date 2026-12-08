import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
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

/** Owner dashboard: calendar and cancellations. */
@Controller('tenants/:tenantId/bookings')
@UseGuards(AuthGuard)
export class TenantBookingController {
  constructor(private readonly bookings: BookingService, private readonly business: BusinessService) {}

  @Get()
  async list(
    @CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Query('from') from: string, @Query('to') to: string,
  ) {
    await this.business.assertOwner(u.userId, tenantId);
    const f = new Date(from), t = new Date(to);
    if (isNaN(+f) || isNaN(+t) || f >= t) throw new BadRequestException('from/to غير صالحين');
    return this.bookings.listForTenant(tenantId, f, t);
  }

  @Post(':id/cancel') @HttpCode(200)
  async cancel(@CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.business.assertOwner(u.userId, tenantId);
    return this.bookings.cancel(id, { tenantId });
  }
}
