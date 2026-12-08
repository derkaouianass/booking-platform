import { Injectable, Logger } from '@nestjs/common';

/** Delivery channel for OTP codes. WhatsApp/SMS implementations plug in here. */
export abstract class OtpSender {
  /**
   * True only for the development sender: the code never leaves this machine,
   * so outside production the API also returns it (devCode) for the booking page to show.
   */
  readonly isDevSender: boolean = false;
  abstract send(phone: string, code: string): Promise<void>;
}

/** Development sender: prints the code to the log. Never use in production. */
@Injectable()
export class ConsoleOtpSender extends OtpSender {
  override readonly isDevSender = true;
  private readonly logger = new Logger('OTP');
  async send(phone: string, code: string) {
    // A framed block so the code stands out among the other log lines.
    this.logger.warn(`\n\n  ==============================\n   رمز التحقق / OTP code: ${code}\n   الهاتف / phone: ${phone}\n  ==============================\n`);
  }
}
