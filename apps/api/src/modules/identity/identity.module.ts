import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { config } from '../../config.js';
import { AuthGuard } from './auth.guard.js';
import { IdentityController } from './identity.controller.js';
import { IdentityService } from './identity.service.js';
import { ConsoleOtpSender, OtpSender } from './otp-sender.js';

@Module({
  imports: [JwtModule.register({ secret: config.jwtSecret, signOptions: { expiresIn: '30d' } })],
  controllers: [IdentityController],
  providers: [IdentityService, AuthGuard, {
      provide: OtpSender,
      useFactory: () => {
        // Real WhatsApp/SMS senders arrive with the Notifications module.
        if (config.isProduction && process.env.OTP_SENDER !== 'console') {
          throw new Error('No production OTP sender configured (set OTP_SENDER=console only for a closed pilot)');
        }
        return new ConsoleOtpSender();
      },
    }],
  exports: [IdentityService, AuthGuard],
})
export class IdentityModule {}
