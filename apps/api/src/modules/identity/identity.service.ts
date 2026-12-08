import { HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHmac, randomInt, timingSafeEqual } from 'crypto';
import { config } from '../../config.js';
import { DatabaseService, Queryable } from '../../shared/database/database.service.js';
import { normalizePhone } from '../../shared/phone.js';
import { OtpSendOptions, OtpSender } from './otp-sender.js';

export type Role = 'owner' | 'staff';
export interface AuthUser { userId: string; phone: string }

const MAX_CHALLENGES_PER_WINDOW = 3;
const WINDOW_MINUTES = 10;

@Injectable()
export class IdentityService {
  constructor(
    private readonly db: DatabaseService,
    private readonly jwt: JwtService,
    private readonly sender: OtpSender,
  ) {}

  private hash(phone: string, code: string) {
    return createHmac('sha256', config.otpPepper).update(`${phone}:${code}`).digest('hex');
  }

  async requestOtp(
    rawPhone: string, opts: OtpSendOptions = { locale: 'ar' },
  ): Promise<{ phone: string; expiresInSeconds: number; devCode?: string }> {
    const phone = normalizePhone(rawPhone);
    const [{ count }] = await this.db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM identity.otp_challenges
       WHERE phone = $1 AND created_at > now() - make_interval(mins => $2)`,
      [phone, WINDOW_MINUTES],
    );
    if (count >= MAX_CHALLENGES_PER_WINDOW) {
      throw new HttpException('طلبات كثيرة، حاول بعد دقائق', HttpStatus.TOO_MANY_REQUESTS);
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.db.query(
      `INSERT INTO identity.otp_challenges (phone, code_hash, expires_at)
       VALUES ($1, $2, now() + make_interval(secs => $3))`,
      [phone, this.hash(phone, code), config.otpTtlSeconds],
    );
    await this.sender.send(phone, code, opts);
    // Local development only: nothing is really sent, so hand the code to the booking page.
    if (this.sender.isDevSender && !config.isProduction) {
      return { phone, expiresInSeconds: config.otpTtlSeconds, devCode: code };
    }
    return { phone, expiresInSeconds: config.otpTtlSeconds };
  }

  /** Verifies the code and returns a session token. Creates the user on first login. */
  async verifyOtp(rawPhone: string, code: string): Promise<{ token: string; user: AuthUser }> {
    const phone = normalizePhone(rawPhone);
    const user = await this.db.tx(async (c) => {
      const rows = await c.query(
        `SELECT id, code_hash, attempts FROM identity.otp_challenges
         WHERE phone = $1 AND consumed_at IS NULL AND expires_at > now()
         ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [phone],
      );
      const ch = rows.rows[0];
      if (!ch || ch.attempts >= config.otpMaxAttempts) return null;
      const ok = timingSafeEqual(Buffer.from(ch.code_hash), Buffer.from(this.hash(phone, String(code ?? ''))));
      if (!ok) {
        await c.query('UPDATE identity.otp_challenges SET attempts = attempts + 1 WHERE id = $1', [ch.id]);
        return null;
      }
      await c.query('UPDATE identity.otp_challenges SET consumed_at = now() WHERE id = $1', [ch.id]);
      const u = await c.query(
        `INSERT INTO identity.users (phone) VALUES ($1)
         ON CONFLICT (phone) DO UPDATE SET phone = EXCLUDED.phone RETURNING id`,
        [phone],
      );
      return { userId: u.rows[0].id as string, phone };
    });
    if (!user) throw new UnauthorizedException('رمز التحقق غير صحيح أو منتهي الصلاحية');
    const token = await this.jwt.signAsync({ sub: user.userId, phone: user.phone });
    return { token, user };
  }

  async verifyToken(token: string): Promise<AuthUser> {
    try {
      const p = await this.jwt.verifyAsync<{ sub: string; phone: string }>(token);
      return { userId: p.sub, phone: p.phone };
    } catch {
      throw new UnauthorizedException('جلسة غير صالحة');
    }
  }

  async roleIn(userId: string, tenantId: string): Promise<Role | null> {
    const rows = await this.db.query<{ role: Role }>(
      'SELECT role FROM identity.memberships WHERE user_id = $1 AND tenant_id = $2',
      [userId, tenantId],
    );
    return rows[0]?.role ?? null;
  }

  /** Accepts a transaction client so a caller can create a tenant and its owner atomically. */
  async addMembership(q: Queryable, userId: string, tenantId: string, role: Role) {
    await q.query(
      `INSERT INTO identity.memberships (user_id, tenant_id, role) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, tenant_id) DO UPDATE SET role = EXCLUDED.role`,
      [userId, tenantId, role],
    );
  }
}
