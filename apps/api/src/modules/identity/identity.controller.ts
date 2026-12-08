import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { IsIn, IsNotEmpty, IsOptional, IsString, Length } from 'class-validator';
import { IdentityService } from './identity.service.js';

class RequestOtpDto {
  @IsString() @IsNotEmpty() phone: string;
  /** Language of the message. Defaults to Arabic. */
  @IsOptional() @IsIn(['ar', 'fr']) locale?: 'ar' | 'fr';
  /** "Didn't get it on WhatsApp? Send by SMS" button on the booking page. */
  @IsOptional() @IsIn(['whatsapp', 'sms']) channel?: 'whatsapp' | 'sms';
}
class VerifyOtpDto {
  @IsString() @IsNotEmpty() phone: string;
  @IsString() @Length(6, 6) code: string;
}

@Controller('auth/otp')
export class IdentityController {
  constructor(private readonly identity: IdentityService) {}

  @Post('request') @HttpCode(202)
  request(@Body() dto: RequestOtpDto) {
    return this.identity.requestOtp(dto.phone, { locale: dto.locale ?? 'ar', channel: dto.channel });
  }

  @Post('verify') @HttpCode(200)
  verify(@Body() dto: VerifyOtpDto) {
    return this.identity.verifyOtp(dto.phone, dto.code);
  }
}
