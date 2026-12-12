// Shows notifications and lets an approver approve from one. The message is PushMessage in
// apps/api/src/notifications/push.service.ts. It caches nothing.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const canAct = () => (self.Notification?.maxActions ?? 0) > 0;

function show(message) {
  const approve = message.approve && canAct();
  return self.registration.showNotification(message.title, {
    body: message.body,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: message.tag,
    renotify: !!message.tag,
    data: message,
    actions: approve ? [{ action: 'approve', title: 'Approve' }, { action: 'open', title: 'Review it' }] : [],
  });
}

self.addEventListener('push', (event) => {
  let message;
  try {
    message = event.data.json();
  } catch {
    // Browsers require something to be shown for every message.
    message = { title: 'IT Expense Tracker', body: 'You have a new notification.', url: '/notifications' };
  }
  event.waitUntil(show(message));
});

self.addEventListener('notificationclick', (event) => {
  const message = event.notification.data;
  event.notification.close();
  if (event.action === 'approve') {
    event.waitUntil(approve(message));
    return;
  }
  // Where notifications have no buttons, tapping leads to the page with the Approve button.
  const url = message.approve && !canAct() ? `/approve#${message.approve}` : message.url;
  event.waitUntil(self.clients.openWindow(new URL(url, self.location.origin).href));
});

async function approve(message) {
  const result = { body: message.body, url: message.url, tag: message.tag };
  let response;
  try {
    response = await fetch('/api/approval-links/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: message.approve }),
      // The link says who is approving, whoever is signed in here.
      credentials: 'omit',
    });
  } catch {
    // It may have arrived all the same. Trying again is safe: one claim is never approved twice.
    return show({ ...message, title: 'No answer from the server. Try again' });
  }
  if (response.ok) return show({ ...result, title: 'Approved' });
  if (response.status >= 500) return show({ ...message, title: 'Something went wrong. Try again' });
  const reason = await response.json().then((r) => r.message, () => null);
  // Also when it was approved before, from another device for example.
  return show({ ...result, title: 'Nothing was changed', body: `${typeof reason === 'string' ? reason : 'Open the claim to decide it.'}\n${message.body}` });
}
