import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { BadRequestException } from '@nestjs/common';
import { config } from '../config.js';

/** Normalizes "0612345678", "+212 6 12 34 56 78", "00212612345678" to E.164 (+212612345678). */
export function normalizePhone(input: string): string {
  const cleaned = String(input ?? '').trim().replace(/^00/, '+');
  const phone = parsePhoneNumberFromString(cleaned, config.defaultCountry);
  if (!phone || !phone.isValid()) throw new BadRequestException('رقم الهاتف غير صالح');
  return phone.number;
}
