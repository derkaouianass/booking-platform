import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { AuthGuard, CurrentUser } from '../identity/auth.guard.js';
import type { AuthUser } from '../identity/identity.service.js';
import { BusinessService } from '../business/business.service.js';
import { AnalyticsService } from './analytics.service.js';

@Controller('tenants/:tenantId/stats')
@UseGuards(AuthGuard)
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService, private readonly business: BusinessService) {}

  /** GET /tenants/:id/stats?from=2026-12-01&to=2026-12-31 (local dates, both included). Owner only. */
  @Get()
  async stats(
    @CurrentUser() u: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Query('from') from: string, @Query('to') to: string,
  ) {
    await this.business.assertOwner(u.userId, tenantId);
    return this.analytics.stats(await this.business.getTenant(tenantId), String(from ?? ''), String(to ?? ''));
  }
}
