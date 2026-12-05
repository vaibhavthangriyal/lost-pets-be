import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import { FilesController } from './controllers/files.controller';
import { UploadedFile, UploadedFileSchema } from './entities/file.entity';
import { FilesRepository } from './repositories/files.repository';
import { FilesService } from './services/files.service';
import { CLOUD_STORAGE } from './storage/cloud-storage';
import { GcsStorageService } from './storage/gcs-storage.service';
import { S3StorageService } from '../utils/providers/AWS/s3.service';
import { UtilsModule } from '../utils/utils.module';
import { ImageVectorsModule } from '../image-vectors/image-vectors.module';

@Module({
    imports: [
        AuthModule,
        ImageVectorsModule,
        MongooseModule.forFeature([{ name: UploadedFile.name, schema: UploadedFileSchema }]),
        UtilsModule
    ],
    controllers: [FilesController],
    providers: [
        FilesRepository,
        S3StorageService,
        GcsStorageService,
        FilesService,
        {
            provide: CLOUD_STORAGE,
            useFactory: (config: ConfigService, s3: S3StorageService, gcs: GcsStorageService) =>
                config.get<string>('STORAGE_PROVIDER', 's3').trim().toLowerCase() === 'gcs' ? gcs : s3,
            inject: [ConfigService, S3StorageService, GcsStorageService],
        },
    ],
    exports: [FilesService, CLOUD_STORAGE]
})

export class FilesModule { }
