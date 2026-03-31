const INBOX_DB_NAME = "webpush-inbox";
const INBOX_STORE_NAME = "messages";
const INBOX_DB_VERSION = 1;
const MAX_INBOX_ITEMS = 100;
const PUSH_BROADCAST_CHANNEL = "webpush-events";

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(clients.claim());
});

function openInboxDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(INBOX_DB_NAME, INBOX_DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(INBOX_STORE_NAME)) {
        const store = db.createObjectStore(INBOX_STORE_NAME, { keyPath: "id" });
        store.createIndex("receivedAt", "receivedAt", { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveInboxMessage(message) {
  if (!("indexedDB" in self)) {
    return;
  }

  const db = await openInboxDb();

  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(INBOX_STORE_NAME, "readwrite");
      const store = tx.objectStore(INBOX_STORE_NAME);
      store.put(message);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });

    await new Promise((resolve, reject) => {
      const tx = db.transaction(INBOX_STORE_NAME, "readwrite");
      const store = tx.objectStore(INBOX_STORE_NAME);
      const request = store.getAll();

      request.onsuccess = () => {
        const allItems = Array.isArray(request.result) ? request.result : [];
        const removableCount = Math.max(0, allItems.length - MAX_INBOX_ITEMS);

        if (removableCount > 0) {
          const sorted = allItems.sort((a, b) =>
            String(a.receivedAt).localeCompare(String(b.receivedAt))
          );
          const removable = sorted.slice(0, removableCount);
          removable.forEach((item) => store.delete(item.id));
        }
      };

      request.onerror = () => reject(request.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function broadcastPushMessage(message) {
  const windows = await clients.matchAll({
    type: "window",
    includeUncontrolled: true
  });

  windows.forEach((client) => {
    client.postMessage({
      type: "PUSH_RECEIVED",
      payload: message
    });
  });

  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel(PUSH_BROADCAST_CHANNEL);
    channel.postMessage({
      type: "PUSH_RECEIVED",
      payload: message
    });
    channel.close();
  }
}

self.addEventListener("push", (event) => {
  const fallbackPayload = {
    title: "WebPush Demo",
    body: "Ping!",
    url: "http://localhost:4200/"
  };

  let payload = fallbackPayload;

  if (event.data) {
    try {
      const parsed = JSON.parse(event.data.text());
      payload = {
        ...fallbackPayload,
        ...parsed
      };
    } catch {
      payload = {
        ...fallbackPayload,
        body: event.data.text()
      };
    }
  }

  const inboxMessage = {
    id: `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`,
    title: payload.title,
    body: payload.body,
    url: payload.url || "http://localhost:4200/",
    receivedAt: new Date().toISOString()
  };

  event.waitUntil(
    (async () => {
      const notifyPromise = self.registration.showNotification(payload.title, {
        body: payload.body,
        icon: "/assets/notification-icon.svg",
        data: {
          url: payload.url
        }
      });

      // Garante persistencia antes de avisar o app para o contador refletir na hora.
      await saveInboxMessage(inboxMessage);
      await broadcastPushMessage(inboxMessage);
      await notifyPromise;
    })()
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const targetUrl = event.notification?.data?.url || "http://localhost:4200/";

  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if (client.url === targetUrl && "focus" in client) {
          return client.focus();
        }
      }

      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }

      return undefined;
    })
  );
});
