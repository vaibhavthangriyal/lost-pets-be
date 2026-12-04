import { Global, Module } from '@nestjs/common';
import { ImageCompressionService } from './image-compression.service';
import { FcmService } from './providers/GCP/fcm.service';
import { PubSubService } from './providers/GCP/pubsub.service';

@Global()
@Module({ providers: [ImageCompressionService, FcmService, PubSubService], exports: [ImageCompressionService, FcmService, PubSubService] })
export class UtilsModule {}
