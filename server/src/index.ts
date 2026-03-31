import cors from "cors";
import express, { NextFunction, Request, Response } from "express";
import { promises as fs } from "fs";
import path from "path";
import webpush, { PushSubscription, WebPushError } from "web-push";

type NotifyPayload = {
  title?: string;
  body?: string;
  url?: string;
};

type SseNotifyPayload = {
  title?: string;
  body?: string;
  url?: string;
};

type NotifyRequestBody = NotifyPayload & {
  endpoints?: string[];
};

type SubscriptionItem = {
  endpoint: string;
};

type SubscriptionsResponse = {
  success: true;
  total: number;
  subscriptions: SubscriptionItem[];
};

type VapidKeys = {
  publicKey: string;
  privateKey: string;
};

type SseNotificationMessage = {
  id: string;
  source: "sse";
  title: string;
  body: string;
  url: string;
  receivedAt: string;
};

type AsyncRouteHandler = (req: Request, res: Response) => Promise<void>;

const PORT = 3001;
const CLIENT_ORIGIN = "http://localhost:4200";
const CONTACT_EMAIL = "mailto:dev@example.com";

const DATA_DIR = path.resolve(__dirname, "../data");
const SUBSCRIPTIONS_FILE = path.join(DATA_DIR, "subscriptions.json");
const VAPID_FILE = path.join(DATA_DIR, "vapid.json");
const subscriptionSseClients = new Set<Response>();
const notificationSseClients = new Set<Response>();

function asyncRoute(handler: AsyncRouteHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res).catch(next);
  };
}

function toSubscriptionsResponse(
  subscriptions: PushSubscription[]
): SubscriptionsResponse {
  return {
    success: true,
    total: subscriptions.length,
    subscriptions: subscriptions.map((subscription) => ({
      endpoint: subscription.endpoint
    }))
  };
}

function writeSseEvent(res: Response, eventName: string, payload: unknown): void {
  res.write(`event: ${eventName}\n`);
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function broadcastSubscriptions(subscriptions: PushSubscription[]): void {
  if (!subscriptionSseClients.size) {
    return;
  }

  const payload = toSubscriptionsResponse(subscriptions);

  subscriptionSseClients.forEach((client) => {
    writeSseEvent(client, "subscriptions", payload);
  });
}

function normalizeSsePayload(payload: SseNotifyPayload): Required<SseNotifyPayload> {
  return {
    title: payload.title?.trim() || "SSE Demo",
    body: payload.body?.trim() || "Mensagem em tempo real via SSE.",
    url: payload.url?.trim() || "http://localhost:4200/"
  };
}

function buildSseNotificationMessage(
  payload: Required<SseNotifyPayload>
): SseNotificationMessage {
  return {
    id: `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`,
    source: "sse",
    title: payload.title,
    body: payload.body,
    url: payload.url,
    receivedAt: new Date().toISOString()
  };
}

function broadcastSseNotification(message: SseNotificationMessage): number {
  if (!notificationSseClients.size) {
    return 0;
  }

  notificationSseClients.forEach((client) => {
    writeSseEvent(client, "notification", message);
  });

  return notificationSseClients.size;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function writeJsonFile<T>(filePath: string, content: T): Promise<void> {
  await fs.writeFile(filePath, JSON.stringify(content, null, 2), "utf8");
}

async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function ensureDataFiles(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });

  if (!(await fileExists(SUBSCRIPTIONS_FILE))) {
    await writeJsonFile(SUBSCRIPTIONS_FILE, [] as PushSubscription[]);
  }

  if (!(await fileExists(VAPID_FILE))) {
    const generatedKeys = webpush.generateVAPIDKeys();
    await writeJsonFile(VAPID_FILE, generatedKeys);
  }
}

async function loadVapidKeys(): Promise<VapidKeys> {
  const keys = await readJsonFile<VapidKeys | null>(VAPID_FILE, null);

  if (!keys?.publicKey || !keys?.privateKey) {
    const generatedKeys = webpush.generateVAPIDKeys();
    await writeJsonFile(VAPID_FILE, generatedKeys);
    return generatedKeys;
  }

  return keys;
}

async function loadSubscriptions(): Promise<PushSubscription[]> {
  const subscriptions = await readJsonFile<PushSubscription[]>(
    SUBSCRIPTIONS_FILE,
    []
  );

  return subscriptions.filter(
    (subscription) =>
      typeof subscription?.endpoint === "string" &&
      typeof subscription?.keys?.p256dh === "string" &&
      typeof subscription?.keys?.auth === "string"
  );
}

async function saveSubscriptions(subscriptions: PushSubscription[]): Promise<void> {
  await writeJsonFile(SUBSCRIPTIONS_FILE, subscriptions);
}

function normalizeNotifyPayload(payload: NotifyPayload): Required<NotifyPayload> {
  return {
    title: payload.title?.trim() || "WebPush Demo",
    body: payload.body?.trim() || "Ping!",
    url: payload.url?.trim() || "http://localhost:4200/"
  };
}

async function startServer(): Promise<void> {
  await ensureDataFiles();

  const vapidKeys = await loadVapidKeys();
  webpush.setVapidDetails(CONTACT_EMAIL, vapidKeys.publicKey, vapidKeys.privateKey);

  const app = express();

  app.use(
    cors({
      origin: CLIENT_ORIGIN
    })
  );
  app.use(express.json());

  app.get("/health", (_req: Request, res: Response) => {
    res.status(200).json({ status: "ok" });
  });

  app.get("/api/vapid-public-key", (_req: Request, res: Response) => {
    res.status(200).json({ publicKey: vapidKeys.publicKey });
  });

  app.get(
    "/api/subscriptions",
    asyncRoute(async (_req: Request, res: Response) => {
      const subscriptions = await loadSubscriptions();
      res.status(200).json(toSubscriptionsResponse(subscriptions));
    })
  );

  app.get(
    "/api/subscriptions/stream",
    asyncRoute(async (req: Request, res: Response) => {
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders?.();

      subscriptionSseClients.add(res);
      const subscriptions = await loadSubscriptions();
      writeSseEvent(res, "subscriptions", toSubscriptionsResponse(subscriptions));

      const heartbeat = setInterval(() => {
        res.write(": keep-alive\n\n");
      }, 25000);

      req.on("close", () => {
        clearInterval(heartbeat);
        subscriptionSseClients.delete(res);
      });
    })
  );

  app.get(
    "/api/sse/stream",
    asyncRoute(async (req: Request, res: Response) => {
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders?.();

      notificationSseClients.add(res);
      writeSseEvent(res, "connected", {
        success: true,
        activeConnections: notificationSseClients.size
      });

      const heartbeat = setInterval(() => {
        res.write(": keep-alive\n\n");
      }, 25000);

      req.on("close", () => {
        clearInterval(heartbeat);
        notificationSseClients.delete(res);
      });
    })
  );

  app.get("/api/sse/status", (_req: Request, res: Response) => {
    res.status(200).json({
      success: true,
      activeConnections: notificationSseClients.size
    });
  });

  app.post(
    "/api/subscribe",
    asyncRoute(async (req: Request, res: Response) => {
      const subscription = req.body as PushSubscription;

      if (
        !subscription ||
        typeof subscription.endpoint !== "string" ||
        typeof subscription?.keys?.p256dh !== "string" ||
        typeof subscription?.keys?.auth !== "string"
      ) {
        res.status(400).json({ error: "Invalid PushSubscription payload." });
        return;
      }

      const subscriptions = await loadSubscriptions();
      const alreadySaved = subscriptions.some(
        (item) => item.endpoint === subscription.endpoint
      );

      if (!alreadySaved) {
        subscriptions.push(subscription);
        await saveSubscriptions(subscriptions);
        broadcastSubscriptions(subscriptions);
      }

      res.status(200).json({
        success: true,
        alreadySaved,
        totalSubscriptions: subscriptions.length
      });
    })
  );

  app.post(
    "/api/unsubscribe",
    asyncRoute(async (req: Request, res: Response) => {
      const endpoint = req.body?.endpoint as string | undefined;

      if (!endpoint) {
        res.status(400).json({ error: "Field 'endpoint' is required." });
        return;
      }

      const subscriptions = await loadSubscriptions();
      const filtered = subscriptions.filter((item) => item.endpoint !== endpoint);
      const removed = filtered.length !== subscriptions.length;

      if (removed) {
        await saveSubscriptions(filtered);
        broadcastSubscriptions(filtered);
      }

      res.status(200).json({
        success: true,
        removed,
        totalSubscriptions: filtered.length
      });
    })
  );

  app.post(
    "/api/notify",
    asyncRoute(async (req: Request, res: Response) => {
      const requestBody =
        req.body && typeof req.body === "object"
          ? (req.body as NotifyRequestBody)
          : {};
      const payload = normalizeNotifyPayload(requestBody);
      const payloadString = JSON.stringify(payload);
      const requestedEndpoints = Array.isArray(requestBody.endpoints)
        ? requestBody.endpoints.filter((endpoint): endpoint is string => {
            return typeof endpoint === "string" && endpoint.trim().length > 0;
          })
        : null;

      const allSubscriptions = await loadSubscriptions();
      const subscriptions = requestedEndpoints
        ? allSubscriptions.filter((subscription) =>
            requestedEndpoints.includes(subscription.endpoint)
          )
        : allSubscriptions;

      if (!subscriptions.length) {
        res.status(200).json({
          success: true,
          sent: 0,
          failed: 0,
          removedInvalid: 0,
          targetCount: 0,
          message: requestedEndpoints
            ? "No matching subscriptions for selected endpoints."
            : "No active subscriptions."
        });
        return;
      }

      const results = await Promise.allSettled(
        subscriptions.map((subscription) =>
          webpush.sendNotification(subscription, payloadString, {
            TTL: 60,
            urgency: "high"
          })
        )
      );

      let sent = 0;
      let failed = 0;
      const invalidEndpoints = new Set<string>();

      results.forEach((result, index) => {
        if (result.status === "fulfilled") {
          sent += 1;
          return;
        }

        failed += 1;
        const error = result.reason as Partial<WebPushError>;
        if (error?.statusCode === 404 || error?.statusCode === 410) {
          invalidEndpoints.add(subscriptions[index].endpoint);
        }
      });

      let removedInvalid = 0;
      if (invalidEndpoints.size > 0) {
        const filtered = allSubscriptions.filter(
          (subscription) => !invalidEndpoints.has(subscription.endpoint)
        );
        removedInvalid = allSubscriptions.length - filtered.length;
        await saveSubscriptions(filtered);
        broadcastSubscriptions(filtered);
      }

      res.status(200).json({
        success: true,
        sent,
        failed,
        removedInvalid,
        targetCount: subscriptions.length
      });
    })
  );

  app.post(
    "/api/sse/notify",
    asyncRoute(async (req: Request, res: Response) => {
      const requestBody =
        req.body && typeof req.body === "object"
          ? (req.body as SseNotifyPayload)
          : {};

      const payload = normalizeSsePayload(requestBody);
      const message = buildSseNotificationMessage(payload);
      const sent = broadcastSseNotification(message);

      res.status(200).json({
        success: true,
        sent,
        activeConnections: notificationSseClients.size,
        message
      });
    })
  );

  app.use(
    (error: unknown, _req: Request, res: Response, _next: NextFunction) => {
      console.error("Unhandled server error", error);
      res.status(500).json({ error: "Internal server error" });
    }
  );

  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer().catch((error) => {
  console.error("Failed to start server", error);
  process.exit(1);
});
