import { DateTime } from 'luxon';
import type { BookingSnapshot } from '../events/events.js';
import type { TemplateMessage } from './channels.js';

export type Locale = 'ar' | 'fr';
export type ReminderKind = 'reminder_24h' | 'reminder_2h';

export type OutboundMessage =
  | { kind: 'otp'; to: string; locale: Locale; code: string; ttlMinutes: number }
  | { kind: ReminderKind; to: string; locale: Locale; booking: BookingSnapshot };

export interface TemplateNames { otp: string; reminder_24h: string; reminder_2h: string }

/** 'ar-MA' -> 'ar', 'fr-FR' -> 'fr'. Arabic is the default for the Moroccan market. */
export function toLocale(tag: string | null | undefined): Locale {
  return String(tag ?? '').toLowerCase().startsWith('fr') ? 'fr' : 'ar';
}

const text = (value: string) => ({ type: 'text', text: value });

/** Local date and time of the appointment, e.g. "الثلاثاء 15 دجنبر" / "10:30". Never "tomorrow": always explicit. */
export function appointmentTime(b: BookingSnapshot, locale: Locale) {
  const dt = DateTime.fromISO(b.startsAt, { zone: 'utc' }).setZone(b.timezone).setLocale(locale === 'fr' ? 'fr-MA' : 'ar-MA');
  return { date: dt.toFormat('cccc d LLLL'), time: dt.toFormat('HH:mm') };
}

/**
 * Renders a message for both channels. The WhatsApp parameters must match the
 * approved templates documented in docs/whatsapp-setup.md (order matters).
 */
export function render(msg: OutboundMessage, names: TemplateNames): { whatsapp: TemplateMessage; sms: string } {
  if (msg.kind === 'otp') {
    // Authentication template with a copy-code button: the code goes in the body AND the button.
    return {
      whatsapp: {
        name: names.otp, language: msg.locale,
        components: [
          { type: 'body', parameters: [text(msg.code)] },
          { type: 'button', sub_type: 'url', index: '0', parameters: [text(msg.code)] },
        ],
      },
      sms: msg.locale === 'fr'
        ? `${msg.code} est votre code de vérification. Il expire dans ${msg.ttlMinutes} minutes. Ne le partagez avec personne.`
        : `${msg.code} هو رمز التحقق الخاص بك. صالح لمدة ${msg.ttlMinutes} دقائق. لا تشاركه مع أحد.`,
    };
  }

  const b = msg.booking;
  const { date, time } = appointmentTime(b, msg.locale);
  if (msg.kind === 'reminder_24h') {
    // {{1}} shop, {{2}} service, {{3}} date, {{4}} time, {{5}} staff
    return {
      whatsapp: {
        name: names.reminder_24h, language: msg.locale,
        components: [{ type: 'body', parameters: [b.tenantName, b.serviceName, date, time, b.staffName].map(text) }],
      },
      sms: msg.locale === 'fr'
        ? `Rappel: RDV chez ${b.tenantName} (${b.serviceName}) le ${date} à ${time} avec ${b.staffName}. Empêché? Merci d'annuler.`
        : `تذكير: موعدك في ${b.tenantName} (${b.serviceName}) يوم ${date} على الساعة ${time} مع ${b.staffName}. إذا تعذر عليك الحضور المرجو الإلغاء.`,
    };
  }
  // reminder_2h: {{1}} shop, {{2}} time, {{3}} service
  return {
    whatsapp: {
      name: names.reminder_2h, language: msg.locale,
      components: [{ type: 'body', parameters: [b.tenantName, time, b.serviceName].map(text) }],
    },
    sms: msg.locale === 'fr'
      ? `Rappel: votre RDV chez ${b.tenantName} est aujourd'hui à ${time} (${b.serviceName}). À tout à l'heure!`
      : `تذكير: موعدك في ${b.tenantName} اليوم على الساعة ${time} (${b.serviceName}). في انتظارك!`,
  };
}
