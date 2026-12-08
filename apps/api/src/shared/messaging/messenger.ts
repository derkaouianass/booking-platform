import { Logger } from '@nestjs/common';
import { config } from '../../config.js';
import { ChannelError, SmsChannel, WhatsAppChannel } from './channels.js';
import { OutboundMessage, TemplateNames, render } from './messages.js';

export type ChannelName = 'whatsapp' | 'sms';

export interface Delivery { channel: ChannelName; providerMessageId: string | null }

/** Every channel failed. `retryable` is true if at least one failure was temporary. */
export class DeliveryError extends Error {
  constructor(message: string, readonly retryable: boolean) { super(message); }
}

/** Template names come from config; tests may override them. */
export const TEMPLATE_NAMES = Symbol('TEMPLATE_NAMES');
export const defaultTemplateNames = (): TemplateNames => config.messaging.whatsapp.templates;

/**
 * Sends a message on WhatsApp first and falls back to SMS when WhatsApp
 * refuses it synchronously (invalid number, template problem, outage...).
 * Note: "number not on WhatsApp" arrives later through the status webhook,
 * not here; see docs/whatsapp-setup.md.
 */
export class Messenger {
  private readonly logger = new Logger('Messenger');

  constructor(
    private readonly whatsapp: WhatsAppChannel,
    private readonly sms: SmsChannel,
    private readonly names: TemplateNames = defaultTemplateNames(),
  ) {}

  async send(msg: OutboundMessage, opts: { prefer?: ChannelName } = {}): Promise<Delivery> {
    const rendered = render(msg, this.names);
    const order: ChannelName[] = opts.prefer === 'sms' && this.sms.enabled ? ['sms', 'whatsapp'] : ['whatsapp', 'sms'];
    const errors: ChannelError[] = [];
    for (const channel of order) {
      if (channel === 'sms' && !this.sms.enabled) continue;
      try {
        const r = channel === 'whatsapp'
          ? await this.whatsapp.sendTemplate(msg.to, rendered.whatsapp)
          : await this.sms.sendText(msg.to, rendered.sms);
        if (errors.length) this.logger.warn(`${msg.kind} to ${mask(msg.to)} delivered by ${channel} after: ${errors[0].message}`);
        return { channel, providerMessageId: r.providerMessageId };
      } catch (err) {
        const e = err instanceof ChannelError ? err : new ChannelError(String((err as Error)?.message ?? err), true);
        errors.push(new ChannelError(`${channel}: ${e.message}`, e.retryable, e.code));
      }
    }
    throw new DeliveryError(errors.map((e) => e.message).join(' | '), errors.some((e) => e.retryable));
  }
}

/** +212612345678 -> +2126****5678 (keep phone numbers out of logs). */
export const mask = (phone: string) => phone.replace(/^(\+\d{4})\d+(\d{4})$/, '$1****$2');
