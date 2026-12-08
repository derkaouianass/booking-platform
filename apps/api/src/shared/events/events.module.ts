import { Global, Module } from '@nestjs/common';
import { EventBus } from './event-bus.js';
import { InProcessEventBus } from './in-process-event-bus.js';

@Global()
@Module({
  providers: [InProcessEventBus, { provide: EventBus, useExisting: InProcessEventBus }],
  exports: [EventBus, InProcessEventBus],
})
export class EventsModule {}
