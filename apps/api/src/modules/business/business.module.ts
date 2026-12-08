import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { BusinessController, MeController, PublicBusinessController } from './business.controller.js';
import { BusinessService } from './business.service.js';

@Module({
  imports: [IdentityModule],
  controllers: [PublicBusinessController, MeController, BusinessController],
  providers: [BusinessService],
  exports: [BusinessService],
})
export class BusinessModule {}
