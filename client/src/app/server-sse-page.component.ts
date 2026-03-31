import { Component, OnDestroy, OnInit } from "@angular/core";
import { PoNotificationService, PoTagType } from "@po-ui/ng-components";
import { WebPushClientService } from "./web-push-client.service";

@Component({
  selector: "app-server-sse-page",
  standalone: false,
  templateUrl: "./server-sse-page.component.html",
  styleUrls: ["./server-sse-page.component.css"]
})
export class ServerSsePageComponent implements OnInit, OnDestroy {
  sseTitle = "SSE Demo";
  sseBody = "Mensagem em tempo real via SSE.";
  notifyResult = "";
  lastError = "";
  activeConnections = 0;
  loadingStatus = false;
  isSending = false;

  readonly neutralTagType = PoTagType.Neutral;

  private statusTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly webPushService: WebPushClientService,
    private readonly poNotification: PoNotificationService
  ) {}

  async ngOnInit(): Promise<void> {
    await this.refreshSseStatus();
    this.statusTimer = setInterval(() => {
      void this.refreshSseStatus(true);
    }, 4000);
  }

  ngOnDestroy(): void {
    if (this.statusTimer) {
      clearInterval(this.statusTimer);
      this.statusTimer = null;
    }
  }

  get statusLabel(): string {
    if (this.loadingStatus) {
      return "Atualizando";
    }

    if (this.lastError) {
      return "Com erro";
    }

    return "Pronto";
  }

  get statusTagType(): PoTagType {
    if (this.loadingStatus) {
      return PoTagType.Warning;
    }

    if (this.lastError) {
      return PoTagType.Danger;
    }

    return PoTagType.Success;
  }

  async refreshSseStatus(silent = false): Promise<void> {
    if (!silent) {
      this.loadingStatus = true;
    }

    try {
      const response = await this.webPushService.getSseStatus();
      this.activeConnections = response.activeConnections;

      if (!silent) {
        this.lastError = "";
      }
    } catch (error) {
      if (!silent) {
        this.setError(error);
      }
    } finally {
      if (!silent) {
        this.loadingStatus = false;
      }
    }
  }

  async sendSseNotification(): Promise<void> {
    this.isSending = true;
    this.lastError = "";

    try {
      const response = await this.webPushService.sendSseNotification({
        title: this.sseTitle.trim() || "SSE Demo",
        body: this.sseBody.trim() || "Mensagem em tempo real via SSE.",
        url: "http://localhost:4200/"
      });

      this.notifyResult = JSON.stringify(response, null, 2);
      this.poNotification.success("Notificacao SSE enviada.");
      await this.refreshSseStatus(true);
    } catch (error) {
      this.setError(error);
    } finally {
      this.isSending = false;
    }
  }

  private setError(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    this.lastError = message;
    this.poNotification.error(message);
  }
}
