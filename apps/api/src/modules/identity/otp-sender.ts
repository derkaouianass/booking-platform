import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { config } from '../../config.js';
import { Locale } from '../../shared/messaging/messages.js';
import { ChannelName, DeliveryError, Messenger } from '../../shared/messaging/messenger.js';

export interface OtpSendOptions { locale: Locale; channel?: ChannelName }

/** Delivery of OTP codes. Tests replace it with a capturing fake. */
export abstract class OtpSender {
  /**
   * True only when the code never leaves this machine (console mode): outside
   * production the API then also returns it (devCode) for the booking page to show.
   */
  readonly isDevSender: boolean = false;
  abstract send(phone: string, code: string, opts: OtpSendOptions): Promise<void>;
}

/** Prints the code in a framed block so it stands out among the other log lines. */
const logDevCode = (logger: Logger, phone: string, code: string) =>
  logger.warn(`\n\n  ==============================\n   رمز التحقق / OTP code: ${code}\n   الهاتف / phone: ${phone}\n  ==============================\n`);

/**
 * WhatsApp authentication template (copy-code button), SMS as fallback or on request.
 * With MESSAGING_PROVIDER=console nothing is really sent: it behaves as the development sender.
 */
@Injectable()
export class MessengerOtpSender extends OtpSender {
  override readonly isDevSender = config.messaging.provider === 'console';
  private readonly logger = new Logger('OTP');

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
    if (this.isDevSender) logDevCode(this.logger, phone, code);
  }
}

/** Development sender that bypasses messaging entirely: only prints the code. Never use in production. */
@Injectable()
export class ConsoleOtpSender extends OtpSender {
  override readonly isDevSender = true;
  private readonly logger = new Logger('OTP');
  async send(phone: string, code: string) {
    logDevCode(this.logger, phone, code);
  }
}
