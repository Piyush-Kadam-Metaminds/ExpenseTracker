import { api } from './api';

export interface PushDevice { id: string; label: string; endpoint: string; createdAt: string }
/** publicKey is null when this installation does not offer notifications on devices. */
export interface PushSettings { publicKey: string | null; devices: PushDevice[] }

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
}

/** Turns notifications off in this browser, before signing out for example. Never throws. */
export async function turnOffHere(): Promise<void> {
  try {
    if (!pushSupported()) return;
    const registration = await navigator.serviceWorker.getRegistration('/');
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return;
    // This alone stops delivery: the push service then refuses the address.
    await subscription.unsubscribe();
    const { devices } = await api<PushSettings>('/push');
    const here = devices.find((d) => d.endpoint === subscription.endpoint);
    if (here) await api(`/push/devices/${here.id}`, { method: 'DELETE' });
  } catch {
    /* The API forgets the device when the push service next refuses it. */
  }
}

/** Stops notifications that still come to this browser for someone who used it before. Never throws. */
export async function dropOthers(): Promise<void> {
  try {
    const endpoint = await thisEndpoint();
    if (!endpoint) return;
    const { devices } = await api<PushSettings>('/push');
    if (devices.some((d) => d.endpoint === endpoint)) return;
    const registration = await navigator.serviceWorker.getRegistration('/');
    const subscription = await registration?.pushManager.getSubscription();
    // Turned on again while we were asking.
    if (subscription?.endpoint === endpoint) await subscription.unsubscribe();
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
