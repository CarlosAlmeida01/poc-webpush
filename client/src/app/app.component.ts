import {
  ChangeDetectorRef,
  Component,
  NgZone,
  OnDestroy,
  OnInit,
  TemplateRef,
  ViewChild
} from "@angular/core";
import { NavigationEnd, Router } from "@angular/router";
import {
  PoHeaderActionTool,
  PoHeaderActions,
  PoHeaderBrand,
  PoNotificationService,
  PoPageSlideComponent
} from "@po-ui/ng-components";
import { Subscription } from "rxjs";
import { InboxMessage, WebPushClientService } from "./web-push-client.service";

type HeaderInboxItem = {
  id: string;
  displayOrder: string;
  title: string;
  sourceLabel: string;
  body: string;
  receivedAtLabel: string;
  url: string;
  displayUrl: string;
};

@Component({
  selector: "app-root",
  standalone: false,
  templateUrl: "./app.component.html",
  styleUrls: ["./app.component.css"]
})
export class AppComponent implements OnInit, OnDestroy {
  @ViewChild("headerNotificationIcon", { static: true })
  headerNotificationIcon!: TemplateRef<unknown>;

  @ViewChild("notificationsPageSlide")
  notificationsPageSlide?: PoPageSlideComponent;

  readonly brand: PoHeaderBrand = {
    title: "WebPush Demo",
    action: () => this.navigate("/client")
  };

  readonly menuItems: PoHeaderActions[] = [
    {
      label: "Cliente",
      action: () => this.navigate("/client")
    },
    {
      label: "Server",
      action: () => this.navigate("/server")
    },
    {
      label: "Server SSE",
      action: () => this.navigate("/server-sse")
    }
  ];

  headerActionTools: PoHeaderActionTool[] = [];
  inboxMessages: InboxMessage[] = [];
  isRefreshingInbox = false;

  private unsubscribePushListener: (() => void) | null = null;
  private unsubscribeSseListener: (() => void) | null = null;
  private inboxReloadTimer: ReturnType<typeof setInterval> | null = null;
  private inboxSyncTimeouts: Array<ReturnType<typeof setTimeout>> = [];
  private onVisibilityChange: (() => void) | null = null;
  private routeSubscription: Subscription | null = null;
  private inboxGeneration = 0;
  private isClearingInbox = false;
  private isDestroyed = false;

  constructor(
    private readonly router: Router,
    private readonly webPushService: WebPushClientService,
    private readonly poNotification: PoNotificationService,
    private readonly ngZone: NgZone,
    private readonly cdr: ChangeDetectorRef
  ) {}

  async ngOnInit(): Promise<void> {
    this.refreshHeaderActions();

    await this.loadInboxMessages();

    this.unsubscribePushListener = this.webPushService.onPushReceived((message) => {
      this.applyInboxMessages([message, ...this.inboxMessages]);
      this.scheduleInboxSync();
    });

    this.unsubscribeSseListener = this.webPushService.subscribeToSseNotifications(
      (message) => {
        void this.handleSseNotification(message);
      },
      () => {
        // EventSource faz retry automatico; sem ruido visual.
      }
    );

    // Fallback para manter a contagem sincronizada mesmo sem evento do SW.
    this.inboxReloadTimer = setInterval(() => {
      void this.loadInboxMessagesSilently();
    }, 700);

    this.onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void this.loadInboxMessagesSilently();
      }
    };
    document.addEventListener("visibilitychange", this.onVisibilityChange);

    this.routeSubscription = this.router.events.subscribe((event) => {
      if (event instanceof NavigationEnd) {
        this.applyViewUpdate(() => {
          this.refreshHeaderActions();
        });
      }
    });
  }

  ngOnDestroy(): void {
    this.isDestroyed = true;

    if (this.unsubscribePushListener) {
      this.unsubscribePushListener();
      this.unsubscribePushListener = null;
    }

    if (this.unsubscribeSseListener) {
      this.unsubscribeSseListener();
      this.unsubscribeSseListener = null;
    }

    if (this.inboxReloadTimer) {
      clearInterval(this.inboxReloadTimer);
      this.inboxReloadTimer = null;
    }

    this.clearPendingInboxSyncs();

    if (this.onVisibilityChange) {
      document.removeEventListener("visibilitychange", this.onVisibilityChange);
      this.onVisibilityChange = null;
    }

    if (this.routeSubscription) {
      this.routeSubscription.unsubscribe();
      this.routeSubscription = null;
    }
  }

  get inboxCount(): number {
    return this.inboxMessages.length;
  }

  get hasInboxMessages(): boolean {
    return this.inboxCount > 0;
  }

  get isClearingInboxInProgress(): boolean {
    return this.isClearingInbox;
  }

  get headerBadgeText(): string {
    return this.inboxCount > 99 ? "99+" : this.inboxCount.toString();
  }

  get pageSlideInboxItems(): HeaderInboxItem[] {
    return this.mapInboxToHeaderItems(this.inboxMessages);
  }

  openNotificationsSlide(): void {
    this.notificationsPageSlide?.open();
  }

  closeNotificationsSlide(): void {
    this.notificationsPageSlide?.close();
  }

  async refreshInbox(): Promise<void> {
    this.applyViewUpdate(() => {
      this.isRefreshingInbox = true;
    });

    try {
      await this.loadInboxMessages();
    } finally {
      this.applyViewUpdate(() => {
        this.isRefreshingInbox = false;
      });
    }
  }

  async clearInboxFromHeader(): Promise<void> {
    this.applyViewUpdate(() => {
      this.inboxGeneration += 1;
      this.isClearingInbox = true;
    });

    try {
      await this.webPushService.clearInboxMessages();
      this.applyInboxMessages([]);
      this.poNotification.information("Inbox de notificacoes limpa.");
    } catch (error) {
      this.poNotification.error(this.getErrorMessage(error));
    } finally {
      this.applyViewUpdate(() => {
        this.isClearingInbox = false;
      });
    }
  }

  private navigate(path: string): void {
    void this.router.navigateByUrl(path);
  }

  private refreshHeaderActions(): void {
    if (this.isServerRoute()) {
      this.headerActionTools = [];
      return;
    }

    this.headerActionTools = [
      {
        icon: this.headerNotificationIcon as unknown as string,
        tooltip: "Notificacoes recebidas",
        action: () => this.openNotificationsSlide()
      }
    ];
  }

  private async loadInboxMessages(): Promise<void> {
    if (this.isClearingInbox) {
      return;
    }

    const currentGeneration = this.inboxGeneration;

    try {
      const messages = await this.webPushService.listInboxMessages();

      if (this.isClearingInbox || currentGeneration !== this.inboxGeneration) {
        return;
      }

      this.applyInboxMessages(messages);
    } catch (error) {
      this.poNotification.error(this.getErrorMessage(error));
    }
  }

  private async loadInboxMessagesSilently(): Promise<void> {
    if (this.isClearingInbox) {
      return;
    }

    const currentGeneration = this.inboxGeneration;

    try {
      const messages = await this.webPushService.listInboxMessages();

      if (this.isClearingInbox || currentGeneration !== this.inboxGeneration) {
        return;
      }

      this.applyInboxMessages(messages);
    } catch {
      // Sem ruido visual no fallback periodico.
    }
  }

  private applyInboxMessages(messages: InboxMessage[]): void {
    const uniqueMap = new Map<string, InboxMessage>();

    messages.forEach((message) => {
      uniqueMap.set(message.id, message);
    });

    this.applyViewUpdate(() => {
      this.inboxMessages = Array.from(uniqueMap.values()).sort((a, b) =>
        b.receivedAt.localeCompare(a.receivedAt)
      );

      this.refreshHeaderActions();
    });
  }

  private mapInboxToHeaderItems(messages: InboxMessage[]): HeaderInboxItem[] {
    return messages.map((message, index) => ({
      id: message.id,
      displayOrder: `${index + 1}`,
      title: message.title,
      sourceLabel: message.source === "sse" ? "SSE em tempo real" : "Web Push",
      body: message.body,
      receivedAtLabel: new Date(message.receivedAt).toLocaleString(),
      url: message.url || "-",
      displayUrl: this.formatDisplayUrl(message.url || "-")
    }));
  }

  private getErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  private formatDisplayUrl(url: string): string {
    if (!url || url === "-") {
      return "-";
    }

    if (url.length <= 48) {
      return url;
    }

    return `${url.slice(0, 34)}...${url.slice(-10)}`;
  }

  private isServerRoute(): boolean {
    const path = this.router.url.split("?")[0].split("#")[0];
    return path.startsWith("/server");
  }

  private scheduleInboxSync(): void {
    this.clearPendingInboxSyncs();

    const delaysMs = [120, 350, 800];
    delaysMs.forEach((delayMs) => {
      const timeout = setTimeout(() => {
        void this.loadInboxMessagesSilently();
      }, delayMs);
      this.inboxSyncTimeouts.push(timeout);
    });
  }

  private clearPendingInboxSyncs(): void {
    this.inboxSyncTimeouts.forEach((timeout) => clearTimeout(timeout));
    this.inboxSyncTimeouts = [];
  }

  private async handleSseNotification(message: InboxMessage): Promise<void> {
    if (this.isClearingInbox) {
      return;
    }

    try {
      const stored = await this.webPushService.saveInboxMessage({
        ...message,
        source: "sse"
      });
      this.applyInboxMessages([stored, ...this.inboxMessages]);
      this.scheduleInboxSync();
    } catch (error) {
      this.poNotification.error(this.getErrorMessage(error));
    }
  }

  private applyViewUpdate(update: () => void): void {
    if (this.isDestroyed) {
      return;
    }

    this.ngZone.run(() => {
      if (this.isDestroyed) {
        return;
      }

      update();
      this.cdr.detectChanges();
    });
  }
}
