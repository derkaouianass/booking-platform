import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { config } from '../../config.js';
import { AuthGuard } from './auth.guard.js';
import { IdentityController } from './identity.controller.js';
import { IdentityService } from './identity.service.js';
import { MessengerOtpSender, OtpSender } from './otp-sender.js';

@Module({
  imports: [JwtModule.register({ secret: config.jwtSecret, signOptions: { expiresIn: '30d' } })],
  controllers: [IdentityController],
  providers: [IdentityService, AuthGuard, { provide: OtpSender, useClass: MessengerOtpSender }],
  exports: [IdentityService, AuthGuard],
})
export class IdentityModule {}
