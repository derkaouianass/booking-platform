import { ChannelError, SendResult, TemplateMessage, WhatsAppChannel } from './channels.js';

export interface WhatsAppCloudOptions {
  apiVersion: string;      // e.g. v27.0
  phoneNumberId: string;   // the sender number's id in Meta, NOT the phone number itself
  accessToken: string;     // system-user token with whatsapp_business_messaging
  timeoutMs?: number;
}

/**
 * Meta error codes that are worth retrying later (throttling, temporary outages).
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes
 */
const RETRYABLE_CODES = new Set([1, 2, 4, 80007, 130429, 131000, 131016, 131056, 133004]);

/** WhatsApp Business Cloud API: POST /{phone-number-id}/messages with a template. */
export class WhatsAppCloudChannel extends WhatsAppChannel {
  constructor(private readonly opts: WhatsAppCloudOptions, private readonly fetchFn: typeof fetch = fetch) {
    super();
  }

  async sendTemplate(to: string, template: TemplateMessage): Promise<SendResult> {
    const url = `https://graph.facebook.com/${this.opts.apiVersion}/${this.opts.phoneNumberId}/messages`;
    let res: Response;
    try {
      res = await this.fetchFn(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.opts.accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: to.replace(/^\+/, ''),
          type: 'template',
          template: { name: template.name, language: { code: template.language }, components: template.components },
        }),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
      });
    } catch (err) {
      throw new ChannelError(`WhatsApp request failed: ${(err as Error).message}`, true);
    }
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = body?.error ?? {};
      const code = e.code ?? res.status;
      const detail = e.error_data?.details ?? e.message ?? res.statusText;
      const retryable = res.status >= 500 || res.status === 429 || RETRYABLE_CODES.has(Number(e.code));
      throw new ChannelError(`WhatsApp error ${code}: ${detail}`, retryable, code);
    }
    return { providerMessageId: body?.messages?.[0]?.id ?? null };
  }
}
