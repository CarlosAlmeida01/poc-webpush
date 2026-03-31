import {
  ChangeDetectorRef,
  Component,
  NgZone,
  OnDestroy,
  OnInit
} from "@angular/core";
import {
  PoCheckboxGroupOption,
  PoNotificationService,
  PoTagType
} from "@po-ui/ng-components";
import {
  SubscriberItem,
  WebPushClientService
} from "./web-push-client.service";

@Component({
  selector: "app-server-page",
  standalone: false,
  templateUrl: "./server-page.component.html",
  styleUrls: ["./server-page.component.css"]
})
export class ServerPageComponent implements OnInit, OnDestroy {
  subscribers: SubscriberItem[] = [];
  subscriberOptions: PoCheckboxGroupOption[] = [];
  selectedEndpoints = new Set<string>();
  selectedEndpointsModel: string[] = [];
  useSelectedTargets = false;
  notifyTitle = "WebPush Demo";
  notifyBody = "Ping!";
  notifyResult = "";
  lastError = "";
  loadingSubscribers = false;
  isSending = false;
  readonly neutralTagType = PoTagType.Neutral;
  private closeStream: (() => void) | null = null;
  private isDestroyed = false;
  private lastSubscriberCount = 0;

  constructor(
    private readonly webPushService: WebPushClientService,
    private readonly poNotification: PoNotificationService,
    private readonly ngZone: NgZone,
    private readonly cdr: ChangeDetectorRef
  ) {}

  async ngOnInit(): Promise<void> {
    await this.loadSubscribers();
    this.closeStream = this.webPushService.subscribeToSubscribersStream(
      (subscribers) => {
        const previousCount = this.lastSubscriberCount;

        this.applyViewUpdate(() => {
          this.subscribers = subscribers;
          this.refreshSubscriberOptions();
          this.keepOnlyActiveSelections();
          this.lastSubscriberCount = subscribers.length;
        });

        if (subscribers.length > previousCount) {
          this.poNotification.information(
            `Nova inscricao recebida. Total de inscritos: ${subscribers.length}.`
          );
        }
      },
      () => {
        // EventSource faz retry automático; não precisa bloquear UI.
      }
    );
  }

  ngOnDestroy(): void {
    this.isDestroyed = true;

    if (this.closeStream) {
      this.closeStream();
      this.closeStream = null;
    }
  }

  async refreshSubscribers(): Promise<void> {
    await this.loadSubscribers();
  }

  async sendPush(): Promise<void> {
    this.applyViewUpdate(() => {
      this.lastError = "";
      this.isSending = true;
    });

    try {
      if (this.useSelectedTargets && this.selectedEndpoints.size === 0) {
        throw new Error("Selecione ao menos um inscrito ou envie para todos.");
      }

      const endpoints = this.useSelectedTargets
        ? Array.from(this.selectedEndpoints)
        : undefined;

      const response = await this.webPushService.sendNotification(
        {
          title: this.notifyTitle.trim() || "WebPush Demo",
          body: this.notifyBody.trim() || "Ping!"
        },
        endpoints
      );

      this.notifyResult = JSON.stringify(response, null, 2);
      this.poNotification.success("Notificacao enviada para os destinatarios alvo.");
      await this.loadSubscribers();
    } catch (error) {
      this.setError(error);
    } finally {
      this.applyViewUpdate(() => {
        this.isSending = false;
      });
    }
  }

  get subscribersStatusLabel(): string {
    if (this.loadingSubscribers) {
      return "Carregando";
    }

    if (this.lastError) {
      return "Com erro";
    }

    return "Pronto";
  }

  get subscribersStatusTagType(): PoTagType {
    if (this.loadingSubscribers) {
      return PoTagType.Warning;
    }

    if (this.lastError) {
      return PoTagType.Danger;
    }

    return PoTagType.Success;
  }

  get canSendPush(): boolean {
    if (this.isSending) {
      return false;
    }

    if (!this.useSelectedTargets) {
      return true;
    }

    return this.selectedEndpoints.size > 0;
  }

  get selectedCount(): number {
    return this.selectedEndpoints.size;
  }

  get targetCount(): number {
    return this.useSelectedTargets ? this.selectedCount : this.subscribers.length;
  }

  get modeLabel(): string {
    return this.useSelectedTargets ? "Selecionados" : "Todos";
  }

  selectAllSubscribers(): void {
    this.selectedEndpoints = new Set(
      this.subscribers.map((subscriber) => subscriber.endpoint)
    );
    this.syncSelectionModel();
  }

  clearSelectedSubscribers(): void {
    this.selectedEndpoints.clear();
    this.syncSelectionModel();
  }

  onSelectedEndpointsChange(endpoints: string[]): void {
    this.selectedEndpoints = new Set(endpoints ?? []);
    this.syncSelectionModel();
  }

  formatEndpoint(endpoint: string): string {
    if (endpoint.length <= 64) {
      return endpoint;
    }

    return `${endpoint.slice(0, 42)}...${endpoint.slice(-16)}`;
  }

  private async loadSubscribers(): Promise<void> {
    this.applyViewUpdate(() => {
      this.loadingSubscribers = true;
      this.lastError = "";
    });

    try {
      const subscribers = await this.webPushService.listSubscribers();
      this.applyViewUpdate(() => {
        this.subscribers = subscribers;
        this.refreshSubscriberOptions();
        this.keepOnlyActiveSelections();
        this.lastSubscriberCount = subscribers.length;
      });
    } catch (error) {
      this.setError(error);
    } finally {
      this.applyViewUpdate(() => {
        this.loadingSubscribers = false;
      });
    }
  }

  private keepOnlyActiveSelections(): void {
    const activeEndpoints = new Set(
      this.subscribers.map((subscriber) => subscriber.endpoint)
    );

    this.selectedEndpoints = new Set(
      Array.from(this.selectedEndpoints).filter((endpoint) =>
        activeEndpoints.has(endpoint)
      )
    );
    this.syncSelectionModel();
  }

  private refreshSubscriberOptions(): void {
    this.subscriberOptions = this.subscribers.map((subscriber) => ({
      value: subscriber.endpoint,
      label: this.formatEndpoint(subscriber.endpoint)
    }));
  }

  private syncSelectionModel(): void {
    this.selectedEndpointsModel = Array.from(this.selectedEndpoints);
  }

  private setError(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);

    this.applyViewUpdate(() => {
      this.lastError = message;
    });

    this.poNotification.error(message);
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
