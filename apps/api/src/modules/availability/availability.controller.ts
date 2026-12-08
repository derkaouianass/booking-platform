import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { BusinessService } from '../business/business.service.js';
import { AvailabilityService } from './availability.service.js';

@Controller('public/tenants/:slug/availability')
export class AvailabilityController {
  constructor(private readonly availability: AvailabilityService, private readonly business: BusinessService) {}

  /** GET /public/tenants/salon-amine/availability?serviceId=...&date=2026-12-10[&staffId=...] */
  @Get()
  async get(
    @Param('slug') slug: string,
    @Query('serviceId', ParseUUIDPipe) serviceId: string,
    @Query('date') date: string,
    @Query('staffId') staffId?: string,
  ) {
    const tenant = await this.business.getTenantBySlug(slug);
    return { timezone: tenant.timezone, date, slots: await this.availability.slots(tenant, serviceId, date, staffId) };
  }
}
