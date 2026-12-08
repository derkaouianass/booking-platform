import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap.js';
import { ConsoleOtpSender, OtpSender } from '../src/modules/identity/otp-sender.js';
import { createApp, nextPhone } from './helpers.js';

describe('OTP code in development', () => {
  let devApp: INestApplication;
  let realApp: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OtpSender).useValue(new ConsoleOtpSender()).compile();
    devApp = configureApp(moduleRef.createNestApplication());
    await devApp.init();
    ({ app: realApp } = await createApp());
  });
  afterAll(async () => { await devApp?.close(); await realApp?.close(); });

  it('the console sender returns the code so the booking page can show it, and it works', async () => {
    const phone = nextPhone();
    const res = await request(devApp.getHttpServer()).post('/v1/auth/otp/request').send({ phone }).expect(202);
    expect(res.body.devCode).toMatch(/^\d{6}$/);
    await request(devApp.getHttpServer()).post('/v1/auth/otp/verify').send({ phone, code: res.body.devCode }).expect(200);
  });

  it('a real sender never exposes the code', async () => {
    const res = await request(realApp.getHttpServer()).post('/v1/auth/otp/request').send({ phone: nextPhone() }).expect(202);
    expect(res.body.devCode).toBeUndefined();
  });
});
