import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { config } from '../../config.js';
import { Locale } from '../../shared/messaging/messages.js';
import { ChannelName, DeliveryError, Messenger } from '../../shared/messaging/messenger.js';

export interface OtpSendOptions { locale: Locale; channel?: ChannelName }

/** Delivery of OTP codes. Tests replace it with a capturing fake. */
export abstract class OtpSender {
  abstract send(phone: string, code: string, opts: OtpSendOptions): Promise<void>;
}

/** WhatsApp authentication template (copy-code button), SMS as fallback or on request. */
@Injectable()
export class MessengerOtpSender extends OtpSender {
  constructor(private readonly messenger: Messenger) { super(); }

  async send(phone: string, code: string, opts: OtpSendOptions) {
    try {
      await this.messenger.send(
        { kind: 'otp', to: phone, locale: opts.locale, code, ttlMinutes: Math.round(config.otpTtlSeconds / 60) },
        { prefer: opts.channel },
      );
    } catch (err) {
      if (err instanceof DeliveryError) {
        throw new ServiceUnavailableException({ code: 'OTP_NOT_DELIVERED', message: 'تعذر إرسال رمز التحقق، حاول مرة أخرى بعد قليل' });
      }
      throw err;
    }
  }
}
