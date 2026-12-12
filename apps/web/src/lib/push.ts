import { api } from './api';

export interface PushDevice { id: string; label: string; endpoint: string; createdAt: string }
/** publicKey is null when this installation does not offer notifications on devices. */
export interface PushSettings { publicKey: string | null; devices: PushDevice[] }

/** Held by the one tab that is changing this browser's push address. */
const LOCK = 'push-address';

export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** This browser's push address, if it has one. */
export async function thisEndpoint(): Promise<string | null> {
  if (!pushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration('/');
  return (await registration?.pushManager.getSubscription())?.endpoint ?? null;
}

/** Turns notifications on in this browser. Must run from a click the first time, when the browser asks for permission. */
export async function turnOn(publicKey: string): Promise<PushDevice> {
  if ((await Notification.requestPermission()) !== 'granted') {
    throw new Error('Your browser is blocking notifications from this site. Allow them in its settings for this site, then try again.');
  }
  return navigator.locks.request(LOCK, async () => {
    await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
    const registration = await navigator.serviceWorker.ready;
    // Always a new address: the old one may belong to someone else who used this browser.
    await (await registration.pushManager.getSubscription())?.unsubscribe();
    const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
    const { endpoint, keys } = subscription.toJSON();
    try {
      return await api<PushDevice>('/push/devices', { body: { endpoint, keys } });
    } catch (e) {
      await subscription.unsubscribe();
      throw e;
    }
  });
}

/** Closes notifications still showing and gives up this browser's push address. Never throws. */
async function forgetHere(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker.getRegistration('/');
    if (!registration) return;
    // Their Approve buttons act for the person they were sent to, whoever presses them.
    for (const shown of await registration.getNotifications()) shown.close();
    await (await registration.pushManager.getSubscription())?.unsubscribe();
  } catch {
    /* The API no longer sends to it once the device is removed there. */
  }
}

/** Removes one of the person's devices. Its notifications can no longer approve, even ones already showing. */
export async function turnOff(device: PushDevice): Promise<void> {
  await api(`/push/devices/${device.id}`, { method: 'DELETE' });
  if (device.endpoint === (await thisEndpoint())) await forgetHere();
}

const SIGN_OUT_WAIT_MS = 5_000;

/** Turns notifications off in this browser before signing out. Never throws, and never holds up signing out for long. */
export async function turnOffHere(): Promise<void> {
  async function remove() {
    const endpoint = await thisEndpoint();
    if (!endpoint) return;
    const { devices } = await api<PushSettings>('/push');
    const here = devices.find((d) => d.endpoint === endpoint);
    if (here) await api(`/push/devices/${here.id}`, { method: 'DELETE' });
  }
  if (!pushSupported()) return;
  const done = remove()
    .catch(() => undefined)
    .then(forgetHere);
  await Promise.race([done, new Promise((resolve) => setTimeout(resolve, SIGN_OUT_WAIT_MS))]);
}

/** Stops notifications that still come to this browser for someone who used it before. Never throws. */
export async function dropOthers(): Promise<void> {
  try {
    if (!(await thisEndpoint())) return;
    // Not while another tab is turning them on: its address is not saved yet.
    await navigator.locks.request(LOCK, async () => {
      const endpoint = await thisEndpoint();
      const { devices } = await api<PushSettings>('/push');
      if (!devices.some((d) => d.endpoint === endpoint)) await forgetHere();
    });
  } catch {
    /* Looked at again the next time the app opens. */
  }
}

/** The installation's push key if this person has notifications on in this browser, else null. Never throws. */
export async function onHere(): Promise<string | null> {
  try {
    const endpoint = await thisEndpoint();
    if (!endpoint) return null;
    const { publicKey, devices } = await api<PushSettings>('/push');
    return devices.some((d) => d.endpoint === endpoint) ? publicKey : null;
  } catch {
    return null;
  }
}
