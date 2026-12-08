import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { IsNotEmpty, IsString, Length } from 'class-validator';
import { IdentityService } from './identity.service.js';

class RequestOtpDto {
  @IsString() @IsNotEmpty() phone: string;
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
    return this.identity.requestOtp(dto.phone);
  }

  @Post('verify') @HttpCode(200)
  verify(@Body() dto: VerifyOtpDto) {
    return this.identity.verifyOtp(dto.phone, dto.code);
  }
}
