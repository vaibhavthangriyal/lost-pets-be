import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { GoogleAuth } from 'google-auth-library';

export type PubSubMessage = {
  data?: unknown;
  attributes?: Record<string, string>;
};

export type PubSubReceivedMessage = PubSubMessage & {
  messageId: string;
  publishTime?: string;
  ackId: string;
};

export type PubSubSubscriptionOptions = {
  pollingIntervalMs?: number;
  maxMessages?: number;
};

@Injectable()
export class PubSubService {
  private readonly auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/pubsub'] });
  private readonly runningSubscriptions = new Map<string, boolean>();

  private async projectId(): Promise<string> {
    const configuredProjectId = process.env.GCP_PROJECT_ID ?? process.env.GOOGLE_CLOUD_PROJECT ?? process.env.FIREBASE_PROJECT_ID;
    if (configuredProjectId) return configuredProjectId;
    try {
      return await this.auth.getProjectId();
    } catch (error) {
      throw new ServiceUnavailableException('Pub/Sub project is not configured', { cause: error });
    }
  }

  private async accessToken(): Promise<string> {
    try {
      const token = await this.auth.getAccessToken();
      if (!token) throw new Error('Google credentials did not return an access token');
      return token;
    } catch (error) {
      throw new ServiceUnavailableException('Pub/Sub credentials are not configured', { cause: error });
    }
  }

  private async request<T>(url: string, init: RequestInit): Promise<T> {
    const response = await fetch(url, init);
    if (response.ok) return await response.json() as T;
    const error = await response.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(`Pub/Sub request failed with HTTP ${response.status}: ${error.error?.message ?? 'Unknown error'}`);
  }

  async publish(topic: string, message: PubSubMessage): Promise<string> {
    const [projectId, accessToken] = await Promise.all([this.projectId(), this.accessToken()]);
    const data = message.data === undefined ? undefined : Buffer.from(JSON.stringify(message.data)).toString('base64');
    const result = await this.request<{ messageIds?: string[] }>(
      `https://pubsub.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/topics/${encodeURIComponent(topic)}:publish`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ ...(data ? { data } : {}), ...(message.attributes ? { attributes: message.attributes } : {}) }] }),
      },
    );
    const messageId = result.messageIds?.[0];
    if (!messageId) throw new Error('Pub/Sub publish returned no message ID');
    return messageId;
  }

  async pull(subscription: string, maxMessages = 10): Promise<PubSubReceivedMessage[]> {
    const [projectId, accessToken] = await Promise.all([this.projectId(), this.accessToken()]);
    const result = await this.request<{ receivedMessages?: Array<{ ackId: string; message: { messageId: string; data?: string; attributes?: Record<string, string>; publishTime?: string } }> }>(
      `https://pubsub.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/subscriptions/${encodeURIComponent(subscription)}:pull`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxMessages: Math.max(1, Math.min(maxMessages, 1000)) }),
      },
    );
    return (result.receivedMessages ?? []).map(({ ackId, message }) => ({
      ackId,
      messageId: message.messageId,
      publishTime: message.publishTime,
      attributes: message.attributes,
      data: message.data ? JSON.parse(Buffer.from(message.data, 'base64').toString('utf8')) : undefined,
    }));
  }

  async acknowledge(subscription: string, ackIds: string[]): Promise<void> {
    if (!ackIds.length) return;
    const [projectId, accessToken] = await Promise.all([this.projectId(), this.accessToken()]);
    await this.request<Record<string, never>>(
      `https://pubsub.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/subscriptions/${encodeURIComponent(subscription)}:acknowledge`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ackIds }),
      },
    );
  }

  subscribe(subscription: string, handler: (message: PubSubReceivedMessage) => Promise<void> | void, options: PubSubSubscriptionOptions = {}): () => void {
    const pollingIntervalMs = Math.max(100, options.pollingIntervalMs ?? 1000);
    const maxMessages = options.maxMessages ?? 10;
    if (this.runningSubscriptions.get(subscription)) throw new Error(`Pub/Sub subscription is already running: ${subscription}`);
    this.runningSubscriptions.set(subscription, true);

    const poll = async () => {
      if (!this.runningSubscriptions.get(subscription)) return;
      try {
        const messages = await this.pull(subscription, maxMessages);
        for (const message of messages) {
          try {
            await handler(message);
            await this.acknowledge(subscription, [message.ackId]);
          } catch (error) {
            console.error(`Pub/Sub message handler failed for ${subscription}`, error);
          }
        }
      } catch (error) {
        console.error(`Pub/Sub polling failed for ${subscription}`, error);
      } finally {
        if (this.runningSubscriptions.get(subscription)) setTimeout(() => void poll(), pollingIntervalMs);
      }
    };
    void poll();
    return () => this.runningSubscriptions.delete(subscription);
  }
}
