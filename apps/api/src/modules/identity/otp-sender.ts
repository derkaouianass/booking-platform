import { Injectable, Logger } from '@nestjs/common';

/** Delivery channel for OTP codes. WhatsApp/SMS implementations plug in here. */
export abstract class OtpSender {
  abstract send(phone: string, code: string): Promise<void>;
}

/** Development sender: prints the code to the log. Never use in production. */
@Injectable()
export class ConsoleOtpSender extends OtpSender {
  private readonly logger = new Logger('OTP');
  async send(phone: string, code: string) {
    this.logger.log(`OTP for ${phone}: ${code}`);
  }
}
