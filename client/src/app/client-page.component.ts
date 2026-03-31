import { Component, OnInit } from "@angular/core";
import { PoNotificationService, PoTagType } from "@po-ui/ng-components";
import { WebPushClientService } from "./web-push-client.service";

@Component({
  selector: "app-client-page",
  standalone: false,
  templateUrl: "./client-page.component.html",
  styleUrls: ["./client-page.component.css"]
})
export class ClientPageComponent implements OnInit {
  permission = "default";
  isSubscribed = false;
  serviceWorkerReady = false;
  subscriptionEndpoint = "";
  lastError = "";

  constructor(
    private readonly webPushService: WebPushClientService,
    private readonly poNotification: PoNotificationService
  ) {}

  async ngOnInit(): Promise<void> {
    await this.refreshStatus();
  }

  async allowNotifications(): Promise<void> {
    this.lastError = "";

    try {
      const permission = await this.webPushService.requestPermission();
      await this.refreshStatus();

      if (permission === "granted") {
        this.poNotification.success("Permissao de notificacao concedida.");
      } else {
        this.poNotification.warning(
          "Permissao de notificacao nao concedida pelo navegador."
        );
      }
    } catch (error) {
      this.setError(error);
    }
  }

  async subscribe(): Promise<void> {
    this.lastError = "";

    try {
      await this.webPushService.subscribe();
      await this.refreshStatus();
      this.poNotification.success("Inscricao de push realizada.");
    } catch (error) {
      this.setError(error);
    }
  }

  async unsubscribe(): Promise<void> {
    this.lastError = "";

    try {
      const removed = await this.webPushService.unsubscribe();
      await this.refreshStatus();
      this.poNotification.information(
        removed
          ? "Inscricao removida com sucesso."
          : "Nao havia inscricao ativa para remover."
      );
    } catch (error) {
      this.setError(error);
    }
  }

  get permissionLabel(): string {
    if (this.permission === "granted") {
      return "Concedida";
    }

    if (this.permission === "denied") {
      return "Negada";
    }

    return "Pendente";
  }

  get permissionTagType(): PoTagType {
    if (this.permission === "granted") {
      return PoTagType.Success;
    }

    if (this.permission === "denied") {
      return PoTagType.Danger;
    }

    return PoTagType.Warning;
  }

  get serviceWorkerLabel(): string {
    return this.serviceWorkerReady ? "Ativo" : "Inativo";
  }

  get serviceWorkerTagType(): PoTagType {
    return this.serviceWorkerReady ? PoTagType.Success : PoTagType.Warning;
  }

  get subscriptionLabel(): string {
    return this.isSubscribed ? "Ativa" : "Inativa";
  }

  get subscriptionTagType(): PoTagType {
    return this.isSubscribed ? PoTagType.Success : PoTagType.Neutral;
  }

  private async refreshStatus(): Promise<void> {
    this.permission = this.webPushService.getPermissionStatus();

    try {
      await this.webPushService.ensureServiceWorkerRegistration();

      const subscription = await this.webPushService.getCurrentSubscription();
      this.serviceWorkerReady = true;
      this.isSubscribed = Boolean(subscription);
      this.subscriptionEndpoint = subscription?.endpoint ?? "";
    } catch (error) {
      this.serviceWorkerReady = false;
      this.isSubscribed = false;
      this.subscriptionEndpoint = "";
      this.setError(error);
    }
  }

  private setError(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    this.lastError = message;
    this.poNotification.error(message);
  }
}
