import { createPublicKey, createVerify } from 'node:crypto';
import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

type AppleKey = { kty: string; kid: string; use: string; alg: string; n: string; e: string };
type AppleClaims = { sub?: string; email?: string; email_verified?: boolean | string; iss?: string; aud?: string | string[]; exp?: number };
export type AppleIdentity = { appleId: string; email?: string; displayName: string };

@Injectable()
export class AppleAuthService {
  private keys: { fetchedAt: number; value: AppleKey[] } | null = null;
  constructor(private readonly config: ConfigService) {}

  async verifyCredential(credential: string, displayName?: string): Promise<AppleIdentity> {
    const clientId = this.config.get<string>('APPLE_CLIENT_ID')?.trim();
    if (!clientId) throw new ServiceUnavailableException('Apple authentication is not configured');
    try {
      const [encodedHeader, encodedClaims, encodedSignature] = credential.split('.');
      if (!encodedHeader || !encodedClaims || !encodedSignature) throw new Error('Malformed token');
      const header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString()) as { kid?: string; alg?: string };
      const claims = JSON.parse(Buffer.from(encodedClaims, 'base64url').toString()) as AppleClaims;
      const key = (await this.appleKeys()).find(item => item.kid === header.kid && item.alg === header.alg);
      if (!key || header.alg !== 'RS256') throw new Error('Unknown signing key');
      const verifier = createVerify('RSA-SHA256');
      verifier.update(`${encodedHeader}.${encodedClaims}`);
      verifier.end();
      const publicKey = createPublicKey({ key: { kty: key.kty, n: key.n, e: key.e }, format: 'jwk' });
      if (!verifier.verify(publicKey, Buffer.from(encodedSignature, 'base64url'))) throw new Error('Invalid signature');
      const audienceMatches = Array.isArray(claims.aud) ? claims.aud.includes(clientId) : claims.aud === clientId;
      if (claims.iss !== 'https://appleid.apple.com' || !audienceMatches || !claims.sub || !claims.exp || claims.exp <= Math.floor(Date.now() / 1000) || (claims.email && claims.email_verified !== true && claims.email_verified !== 'true')) throw new Error('Invalid claims');
      return { appleId: claims.sub, email: claims.email?.toLowerCase(), displayName: displayName?.trim() || claims.email?.split('@')[0] || 'Apple user' };
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      throw new UnauthorizedException('Invalid Apple credential');
    }
  }

  private async appleKeys() {
    if (this.keys && Date.now() - this.keys.fetchedAt < 60 * 60 * 1000) return this.keys.value;
    const response = await fetch('https://appleid.apple.com/auth/keys');
    if (!response.ok) throw new ServiceUnavailableException('Could not load Apple signing keys');
    const value = (await response.json()) as { keys: AppleKey[] };
    this.keys = { fetchedAt: Date.now(), value: value.keys };
    return value.keys;
  }
}
