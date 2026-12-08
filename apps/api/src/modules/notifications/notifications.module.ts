import { Module } from '@nestjs/common';
import { ReminderService } from './reminder.service.js';

/** Listens to booking events; sends WhatsApp/SMS reminders. Exposes no API. */
@Module({ providers: [ReminderService], exports: [ReminderService] })
export class NotificationsModule {}
