import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { S3Client, GetObjectCommand, PutObjectCommand, HeadObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { CloudStorage, StoredObject } from '../../../files/storage/cloud-storage';

@Injectable()
export class S3StorageService implements CloudStorage {
  private readonly client = new S3Client({
    region: process.env.AWS_REGION,
    // Browser PUTs use a presigned URL and cannot supply the SDK's generated checksum header.
    requestChecksumCalculation: 'WHEN_REQUIRED',
  });
  private bucketName(): string {
    const name = process.env.AWS_BUCKET;
    if (!name) throw new ServiceUnavailableException('AWS_BUCKET is not configured');
    return name;
  }
  private expiresIn(expiresAt: Date): number {
    const seconds = (expiresAt.getTime() - Date.now()) / 1000;
    return seconds > 1 ? Math.floor(seconds) : 1;
  }
  async createUploadUrl(key: string, contentType: string, expiresAt: Date): Promise<string> {
    const url = await getSignedUrl(this.client, new PutObjectCommand({ Bucket: this.bucketName(), Key: key, ContentType: contentType }), { expiresIn: this.expiresIn(expiresAt) });
    return url;
  }
  async getObject(key: string): Promise<StoredObject | null> {
    try {
      const metadata = await this.client.send(new HeadObjectCommand({ Bucket: this.bucketName(), Key: key }));
      if (metadata.ContentLength == null || !metadata.ContentType) throw new Error('Incomplete S3 object metadata');
      const generation = metadata.VersionId ? `v:${metadata.VersionId}` : `e:${metadata.ETag ?? ''}`;
      return { size: Number(metadata.ContentLength), contentType: metadata.ContentType, generation };
    } catch (error) {
      const err = error as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (err.name === 'NotFound' || err.$metadata?.httpStatusCode === 404) return null;
      throw error;
    }
  }
  async createDownloadUrl(key: string, generation: string, expiresAt: Date, downloadName?: string): Promise<string> {
    const versionId = generation.startsWith('v:') ? generation.slice(2) : undefined;
    const url = await getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucketName(), Key: key, ...(versionId ? { VersionId: versionId } : {}), ...(downloadName ? { ResponseContentDisposition: `attachment; filename="${downloadName.replace(/["\\\r\n]/g, '')}"` } : {}) }), { expiresIn: this.expiresIn(expiresAt) });
    return url;
  }
  async getObjectBuffer(key: string): Promise<Buffer> {
    const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucketName(), Key: key }));
    if (!result.Body) throw new Error('S3 object has no body');
    return Buffer.from(await result.Body.transformToByteArray());
  }
  async uploadObject(key: string, body: Buffer, contentType: string): Promise<StoredObject> {
    const result = await this.client.send(new PutObjectCommand({ Bucket: this.bucketName(), Key: key, Body: body, ContentType: contentType }));
    return { size: body.length, contentType, generation: result.VersionId ? `v:${result.VersionId}` : `e:${result.ETag ?? ''}` };
  }
  async deleteObject(key: string, generation?: string): Promise<void> {
    const versionId = generation?.startsWith('v:') ? generation.slice(2) : undefined;
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucketName(), Key: key, ...(versionId ? { VersionId: versionId } : {}) }));
  }
}
