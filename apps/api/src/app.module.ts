import { Controller, Get, Module } from '@nestjs/common';
import { DatabaseModule } from './shared/database/database.module.js';
import { EventsModule } from './shared/events/events.module.js';
import { AnalyticsModule } from './modules/analytics/analytics.module.js';
import { AvailabilityModule } from './modules/availability/availability.module.js';
import { BookingModule } from './modules/booking/booking.module.js';
import { BusinessModule } from './modules/business/business.module.js';
import { IdentityModule } from './modules/identity/identity.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { MessagingModule } from './shared/messaging/messaging.module.js';

@Controller('health')
class HealthController {
  @Get() health() { return { status: 'ok' }; }
}

@Module({
  imports: [
    DatabaseModule, EventsModule, MessagingModule,
    IdentityModule, BusinessModule, AvailabilityModule, BookingModule, NotificationsModule, AnalyticsModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
