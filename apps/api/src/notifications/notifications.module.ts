import { Global, Module } from '@nestjs/common';
import { MailService } from './mail.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { PushController } from './push.controller';
import { PushService } from './push.service';

@Global()
@Module({
  controllers: [NotificationsController, PushController],
  providers: [MailService, PushService, NotificationsService],
  exports: [MailService, NotificationsService],
})
export class NotificationsModule {}
