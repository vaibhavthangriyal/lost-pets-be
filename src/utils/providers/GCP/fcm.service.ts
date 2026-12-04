import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { GoogleAuth } from 'google-auth-library';

export type FcmMessage = {
  title: string;
  body: string;
  data?: Record<string, string | number | boolean>;
};

type FcmErrorResponse = {
  error?: {
    status?: string;
    message?: string;
    details?: Array<{ errorCode?: string }>;
  };
};

@Injectable()
export class FcmService {
  private readonly auth = new GoogleAuth({
    scopes: ['https://www.googleapis.com/auth/firebase.messaging'],
  });

  private async projectId(): Promise<string> {
    const configuredProjectId = process.env.FIREBASE_PROJECT_ID ?? process.env.GCP_PROJECT_ID ?? process.env.GOOGLE_CLOUD_PROJECT;
    if (configuredProjectId) return configuredProjectId;

    try {
      return await this.auth.getProjectId();
    } catch (error) {
      throw new ServiceUnavailableException('FCM project is not configured', { cause: error });
    }
  }

  private async accessToken(): Promise<string> {
    try {
      const token = await this.auth.getAccessToken();
      if (!token) throw new Error('Google credentials did not return an access token');
      return token;
    } catch (error) {
      throw new ServiceUnavailableException('FCM credentials are not configured', { cause: error });
    }
  }

  async send(tokens: string[], message: FcmMessage): Promise<{ invalidTokens: string[] }> {
    const uniqueTokens = [...new Set(tokens.filter(Boolean))];
    if (!uniqueTokens.length) return { invalidTokens: [] };

    const [projectId, accessToken] = await Promise.all([this.projectId(), this.accessToken()]);
    const results = await Promise.all(uniqueTokens.map(token => this.sendToToken(projectId, accessToken, token, message)));
    return { invalidTokens: results.flatMap((invalid, index) => invalid ? [uniqueTokens[index]] : []) };
  }

  private async sendToToken(projectId: string, accessToken: string, token: string, message: FcmMessage): Promise<boolean> {
    const response = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          token,
          notification: { title: message.title, body: message.body },
          ...(message.data ? { data: Object.fromEntries(Object.entries(message.data).map(([key, value]) => [key, String(value)])) } : {}),
        },
      }),
    });

    if (response.ok) return false;

    const error = await response.json().catch(() => ({})) as FcmErrorResponse;
    const errorCode = error.error?.details?.find(detail => detail.errorCode)?.errorCode;
    if (errorCode === 'UNREGISTERED' || errorCode === 'INVALID_ARGUMENT') return true;

    throw new Error(`FCM request failed with HTTP ${response.status}: ${error.error?.message ?? 'Unknown error'}`);
  }
}
