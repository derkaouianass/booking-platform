import { Global, Module } from '@nestjs/common';
import { config } from '../../config.js';
import { ConsoleSmsChannel, ConsoleWhatsAppChannel, DisabledSmsChannel, SmsChannel, WhatsAppChannel } from './channels.js';
import { Messenger, TEMPLATE_NAMES, defaultTemplateNames } from './messenger.js';
import { WhatsAppCloudChannel } from './whatsapp-cloud.channel.js';

/**
 * Outbound messaging shared by Identity (OTP, synchronous) and Notifications
 * (reminders, event-driven). Swap channels by overriding WhatsAppChannel /
 * SmsChannel (tests use in-memory fakes).
 */
@Global()
@Module({
  providers: [
    {
      provide: WhatsAppChannel,
      useFactory: () => config.messaging.provider === 'whatsapp'
        ? new WhatsAppCloudChannel(config.messaging.whatsapp)
        : new ConsoleWhatsAppChannel(),
    },
    {
      provide: SmsChannel,
      useFactory: () => config.messaging.smsProvider === 'console' ? new ConsoleSmsChannel() : new DisabledSmsChannel(),
    },
    { provide: TEMPLATE_NAMES, useFactory: defaultTemplateNames },
    {
      provide: Messenger,
      inject: [WhatsAppChannel, SmsChannel, TEMPLATE_NAMES],
      useFactory: (wa: WhatsAppChannel, sms: SmsChannel, names) => new Messenger(wa, sms, names),
    },
  ],
  exports: [Messenger, WhatsAppChannel, SmsChannel],
})
export class MessagingModule {}
