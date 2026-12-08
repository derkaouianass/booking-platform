import { Module } from '@nestjs/common';
import { AvailabilityModule } from '../availability/availability.module.js';
import { BusinessModule } from '../business/business.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { PublicBookingController, TenantBookingController } from './booking.controller.js';
import { BookingService } from './booking.service.js';

@Module({
  imports: [IdentityModule, BusinessModule, AvailabilityModule],
  controllers: [PublicBookingController, TenantBookingController],
  providers: [BookingService],
  exports: [BookingService],
})
export class BookingModule {}
