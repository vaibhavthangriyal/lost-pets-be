import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';

export type GoogleIdentity = { googleId: string; email?: string; displayName: string };

@Injectable()
export class GoogleAuthService {
  private readonly client: OAuth2Client | null;

  constructor(private readonly config: ConfigService) {
    const clientId = this.config.get<string>('GOOGLE_CLIENT_ID')?.trim();
    const clientSecret = this.config.get<string>('GOOGLE_CLIENT_SECRET')?.trim();
    this.client = clientId ? new OAuth2Client(clientId, clientSecret) : null;
  }

  async verifyCredential(credential: string): Promise<GoogleIdentity> {
    const clientId = this.config.get<string>('GOOGLE_CLIENT_ID')?.trim();
    if (!clientId || !this.client) throw new ServiceUnavailableException('Google authentication is not configured');
    const androidClientId = this.config.get<string>('GOOGLE_ANDROID_CLIENT_ID')?.trim();
    try {
      const ticket = await this.client.verifyIdToken({ idToken: credential, audience: androidClientId ? [clientId, androidClientId] : clientId });
      const payload = ticket.getPayload();
      if (!payload?.sub || !payload.name || (payload.email && payload.email_verified !== true)) throw new UnauthorizedException('Google account profile is incomplete');
      return { googleId: payload.sub, email: payload.email?.toLowerCase(), displayName: payload.name.trim() };
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      throw new UnauthorizedException('Invalid Google credential');
    }
  }
}
