import { Injectable, Logger } from '@nestjs/common';

/** A WhatsApp template message, ready for the Cloud API `template` field. */
export interface TemplateMessage {
  name: string;
  language: string;       // Meta language code: 'ar', 'fr'
  components: unknown[];  // body/button parameters
}

export interface SendResult {
  providerMessageId: string | null;
}

/** A channel failure. `retryable` tells the caller whether trying later may succeed. */
export class ChannelError extends Error {
  constructor(message: string, readonly retryable: boolean, readonly code?: string | number) {
    super(message);
  }
}

/** Business-initiated WhatsApp messages must use pre-approved templates. */
export abstract class WhatsAppChannel {
  abstract sendTemplate(to: string, template: TemplateMessage): Promise<SendResult>;
}

/** Plain SMS. Used as a fallback, or on request ("send the code by SMS"). */
export abstract class SmsChannel {
  abstract readonly enabled: boolean;
  abstract sendText(to: string, text: string): Promise<SendResult>;
}

/** Development WhatsApp channel: logs what would be sent. */
@Injectable()
export class ConsoleWhatsAppChannel extends WhatsAppChannel {
  private readonly logger = new Logger('WhatsApp(console)');
  async sendTemplate(to: string, t: TemplateMessage): Promise<SendResult> {
    this.logger.log(`${to} <- ${t.name}/${t.language} ${JSON.stringify(t.components)}`);
    return { providerMessageId: null };
  }
}

@Injectable()
export class ConsoleSmsChannel extends SmsChannel {
  readonly enabled = true;
  private readonly logger = new Logger('SMS(console)');
  async sendText(to: string, text: string): Promise<SendResult> {
    this.logger.log(`${to} <- ${text}`);
    return { providerMessageId: null };
  }
}

/** No SMS provider configured yet: the fallback is skipped. */
export class DisabledSmsChannel extends SmsChannel {
  readonly enabled = false;
  async sendText(): Promise<SendResult> {
    throw new ChannelError('SMS provider not configured', false);
  }
}
