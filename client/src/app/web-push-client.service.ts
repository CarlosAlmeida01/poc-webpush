import { HttpClient } from "@angular/common/http";
import { Injectable, NgZone } from "@angular/core";
import { firstValueFrom } from "rxjs";

type NotifyPayload = {
  title: string;
  body: string;
  url?: string;
};

export type SubscriberItem = {
  endpoint: string;
};

export type InboxSource = "push" | "sse";

export type InboxMessage = {
  id: string;
  title: string;
  body: string;
  url: string;
  receivedAt: string;
  source: InboxSource;
};

type SubscribersResponse = {
  success: boolean;
  total: number;
  subscriptions: SubscriberItem[];
};

type SseStatusResponse = {
  success: boolean;
  activeConnections: number;
};

@Injectable({
  providedIn: "root"
})
export class WebPushClientService {
  private readonly apiBase = "http://localhost:3001/api";
  private readonly inboxDbName = "webpush-inbox";
  private readonly inboxStoreName = "messages";
  private readonly inboxDbVersion = 1;
  private readonly maxInboxItems = 100;
  private readonly pushBroadcastChannelName = "webpush-events";
  private registrationPromise: Promise<ServiceWorkerRegistration> | null = null;
  private cachedVapidPublicKey: string | null = null;

  constructor(
    private readonly http: HttpClient,
    private readonly ngZone: NgZone
  ) {}

  getPermissionStatus(): NotificationPermission {
    if (typeof Notification === "undefined") {
      return "default";
    }

    return Notification.permission;
  }

  async ensureServiceWorkerRegistration(): Promise<ServiceWorkerRegistration> {
    if (!("serviceWorker" in navigator)) {
      throw new Error("Service Worker is not supported in this browser.");
    }

    if (!this.registrationPromise) {
      this.registrationPromise = navigator.serviceWorker.register("/sw-webpush.js", {
        scope: "/"
      });
    }

    const registration = await this.registrationPromise;
    await registration.update();
    await navigator.serviceWorker.ready;

    return registration;
  }

  async requestPermission(): Promise<NotificationPermission> {
    if (typeof Notification === "undefined") {
      throw new Error("Notifications are not supported in this browser.");
    }

    return Notification.requestPermission();
  }

  async getCurrentSubscription(): Promise<PushSubscription | null> {
    const registration = await this.ensureServiceWorkerRegistration();
    return registration.pushManager.getSubscription();
  }

  async subscribe(): Promise<PushSubscription> {
    if (this.getPermissionStatus() !== "granted") {
      throw new Error("Notification permission must be 'granted' before subscribing.");
    }

    const registration = await this.ensureServiceWorkerRegistration();
    const existingSubscription = await registration.pushManager.getSubscription();

    if (existingSubscription) {
      await firstValueFrom(
        this.http.post(`${this.apiBase}/subscribe`, existingSubscription.toJSON())
      );
      return existingSubscription;
    }

    const vapidPublicKey = await this.getVapidPublicKey();
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: this.urlBase64ToUint8Array(vapidPublicKey) as BufferSource
    });

    await firstValueFrom(this.http.post(`${this.apiBase}/subscribe`, subscription.toJSON()));
    return subscription;
  }

  async unsubscribe(): Promise<boolean> {
    const registration = await this.ensureServiceWorkerRegistration();
    const subscription = await registration.pushManager.getSubscription();

    if (!subscription) {
      return false;
    }

    const endpoint = subscription.endpoint;
    await subscription.unsubscribe();

    await firstValueFrom(this.http.post(`${this.apiBase}/unsubscribe`, { endpoint }));
    return true;
  }

  async sendTestPush(payload?: NotifyPayload): Promise<unknown> {
    const requestPayload: NotifyPayload = payload ?? {
      title: "WebPush Demo",
      body: "Ping!",
      url: "http://localhost:4200/"
    };

    return firstValueFrom(this.http.post(`${this.apiBase}/notify`, requestPayload));
  }

  async sendNotification(payload: NotifyPayload, endpoints?: string[]): Promise<unknown> {
    const requestBody = endpoints?.length
      ? {
          ...payload,
          endpoints
        }
      : payload;

    return firstValueFrom(this.http.post(`${this.apiBase}/notify`, requestBody));
  }

  async sendSseNotification(payload: NotifyPayload): Promise<unknown> {
    return firstValueFrom(this.http.post(`${this.apiBase}/sse/notify`, payload));
  }

  async getSseStatus(): Promise<SseStatusResponse> {
    return firstValueFrom(this.http.get<SseStatusResponse>(`${this.apiBase}/sse/status`));
  }

  async listSubscribers(): Promise<SubscriberItem[]> {
    const response = await firstValueFrom(
      this.http.get<SubscribersResponse>(`${this.apiBase}/subscriptions`)
    );

    return response?.subscriptions ?? [];
  }

  subscribeToSubscribersStream(
    callback: (subscribers: SubscriberItem[]) => void,
    onError?: (error: unknown) => void
  ): () => void {
    if (typeof EventSource === "undefined") {
      onError?.(new Error("EventSource is not supported in this browser."));
      return () => {};
    }

    const eventSource = new EventSource(`${this.apiBase}/subscriptions/stream`);

    eventSource.addEventListener("subscriptions", (event) => {
      try {
        const payload = JSON.parse((event as MessageEvent<string>).data) as
          | SubscribersResponse
          | undefined;
        this.ngZone.run(() => {
          callback(payload?.subscriptions ?? []);
        });
      } catch (error) {
        this.ngZone.run(() => {
          onError?.(error);
        });
      }
    });

    eventSource.onerror = (error) => {
      this.ngZone.run(() => {
        onError?.(error);
      });
    };

    return () => {
      eventSource.close();
    };
  }

  subscribeToSseNotifications(
    callback: (message: InboxMessage) => void,
    onError?: (error: unknown) => void
  ): () => void {
    if (typeof EventSource === "undefined") {
      onError?.(new Error("EventSource is not supported in this browser."));
      return () => {};
    }

    const eventSource = new EventSource(`${this.apiBase}/sse/stream`);

    eventSource.addEventListener("notification", (event) => {
      try {
        const payload = JSON.parse((event as MessageEvent<string>).data) as
          | Partial<InboxMessage>
          | undefined;
        const normalized = this.normalizeInboxMessage(payload, "sse");

        this.ngZone.run(() => {
          callback(normalized);
        });
      } catch (error) {
        this.ngZone.run(() => {
          onError?.(error);
        });
      }
    });

    eventSource.onerror = (error) => {
      this.ngZone.run(() => {
        onError?.(error);
      });
    };

    return () => {
      eventSource.close();
    };
  }

  onPushReceived(callback: (message: InboxMessage) => void): () => void {
    const handlePayload = (event: MessageEvent) => {
      const data = event.data as
        | { type?: string; payload?: Partial<InboxMessage> }
        | undefined;

      if (data?.type === "PUSH_RECEIVED" && data.payload) {
        const normalized = this.normalizeInboxMessage(data.payload, "push");

        this.ngZone.run(() => {
          callback(normalized);
        });
      }
    };

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", handlePayload);
    }

    let channel: BroadcastChannel | null = null;
    let channelHandler: ((event: MessageEvent) => void) | null = null;

    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(this.pushBroadcastChannelName);
      channelHandler = (event: MessageEvent) => handlePayload(event);
      channel.addEventListener("message", channelHandler);
    }

    return () => {
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("message", handlePayload);
      }

      if (channel && channelHandler) {
        channel.removeEventListener("message", channelHandler);
      }

      channel?.close();
    };
  }

  async listInboxMessages(): Promise<InboxMessage[]> {
    if (!("indexedDB" in window)) {
      return [];
    }

    const db = await this.openInboxDb();

    try {
      return await new Promise<InboxMessage[]>((resolve, reject) => {
        const tx = db.transaction(this.inboxStoreName, "readonly");
        const store = tx.objectStore(this.inboxStoreName);
        const request = store.getAll();

        request.onsuccess = () => {
          const messages = (request.result as Array<Partial<InboxMessage>>)
            .map((message) => this.normalizeInboxMessage(message, "push"))
            .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
          resolve(messages);
        };
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  }

  async saveInboxMessage(message: Partial<InboxMessage> & { source: InboxSource }): Promise<InboxMessage> {
    const normalized = this.normalizeInboxMessage(message, message.source);

    if (!("indexedDB" in window)) {
      return normalized;
    }

    const db = await this.openInboxDb();

    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(this.inboxStoreName, "readwrite");
        tx.objectStore(this.inboxStoreName).put(normalized);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });

      await this.trimInbox(db);
      return normalized;
    } finally {
      db.close();
    }
  }

  async clearInboxMessages(): Promise<void> {
    if (!("indexedDB" in window)) {
      return;
    }

    const db = await this.openInboxDb();

    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(this.inboxStoreName, "readwrite");
        tx.objectStore(this.inboxStoreName).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }

  private async getVapidPublicKey(): Promise<string> {
    if (this.cachedVapidPublicKey) {
      return this.cachedVapidPublicKey;
    }

    const response = await firstValueFrom(
      this.http.get<{ publicKey: string }>(`${this.apiBase}/vapid-public-key`)
    );

    if (!response?.publicKey) {
      throw new Error("Server did not return a valid VAPID public key.");
    }

    this.cachedVapidPublicKey = response.publicKey;
    return response.publicKey;
  }

  private urlBase64ToUint8Array(base64String: string): Uint8Array {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding)
      .replace(/-/g, "+")
      .replace(/_/g, "/");
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));

    for (let i = 0; i < rawData.length; i += 1) {
      outputArray[i] = rawData.charCodeAt(i);
    }

    return outputArray;
  }

  private normalizeInboxMessage(
    message: Partial<InboxMessage> | undefined,
    sourceFallback: InboxSource
  ): InboxMessage {
    const source = message?.source === "sse" ? "sse" : sourceFallback;

    return {
      id: message?.id?.trim() || `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`,
      title: message?.title?.trim() || (source === "sse" ? "SSE Demo" : "WebPush Demo"),
      body: message?.body?.trim() || "Sem conteudo.",
      url: message?.url?.trim() || "http://localhost:4200/",
      receivedAt: message?.receivedAt?.trim() || new Date().toISOString(),
      source
    };
  }

  private async trimInbox(db: IDBDatabase): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(this.inboxStoreName, "readwrite");
      const store = tx.objectStore(this.inboxStoreName);
      const request = store.getAll();

      request.onsuccess = () => {
        const allItems = Array.isArray(request.result)
          ? (request.result as Array<Partial<InboxMessage>>)
          : [];

        const removableCount = Math.max(0, allItems.length - this.maxInboxItems);

        if (removableCount > 0) {
          const sorted = allItems
            .map((item) => this.normalizeInboxMessage(item, "push"))
            .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));

          sorted.slice(0, removableCount).forEach((item) => {
            store.delete(item.id);
          });
        }
      };

      request.onerror = () => reject(request.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  private async openInboxDb(): Promise<IDBDatabase> {
    return new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(this.inboxDbName, this.inboxDbVersion);

      request.onupgradeneeded = () => {
        const db = request.result;

        if (!db.objectStoreNames.contains(this.inboxStoreName)) {
          const store = db.createObjectStore(this.inboxStoreName, {
            keyPath: "id"
          });
          store.createIndex("receivedAt", "receivedAt", { unique: false });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
}
