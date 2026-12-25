import { useEffect, useState } from "react";
import { api } from "../api.js";
import type { Device } from "../types.js";

const DEVICE_KEY = "steward.pushDeviceId";

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function Settings() {
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const [devices, setDevices] = useState<Device[]>([]);
  const [thisDevice, setThisDevice] = useState<string | null>(() => localStorage.getItem(DEVICE_KEY));
  const [status, setStatus] = useState<string | null>(null);

  const refresh = () =>
    api
      .devices()
      .then((r) => setDevices(r.devices))
      .catch((e: Error) => setStatus(e.message));
  useEffect(() => {
    void refresh();
  }, []);

  const enable = async () => {
    setStatus(null);
    try {
      if ((await Notification.requestPermission()) !== "granted") return setStatus("Notifications are blocked for this app.");
      const reg = await navigator.serviceWorker.ready;
      const { publicKey } = await api.vapidKey();
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
      const { device } = await api.addDevice(sub.toJSON());
      localStorage.setItem(DEVICE_KEY, device.id);
      setThisDevice(device.id);
      setStatus("Notifications are on for this device.");
      await refresh();
    } catch (e) {
      setStatus(`Could not turn on notifications: ${(e as Error).message}`);
    }
  };

  const disable = async () => {
    const reg = await navigator.serviceWorker.ready;
    await (await reg.pushManager.getSubscription())?.unsubscribe();
    if (thisDevice) await api.removeDevice(thisDevice);
    localStorage.removeItem(DEVICE_KEY);
    setThisDevice(null);
    setStatus("Notifications are off for this device.");
    await refresh();
  };

  const remove = async (id: string) => {
    await api.removeDevice(id);
    if (id === thisDevice) {
      localStorage.removeItem(DEVICE_KEY);
      setThisDevice(null);
    }
    await refresh();
  };

  return (
    <div className="page">
      <h2>Settings</h2>
      <section>
        <h3>Notifications</h3>
        {!supported ? (
          <p className="muted">This browser can't receive notifications. On iPhone, add steward to the Home Screen first.</p>
        ) : thisDevice && devices.some((d) => d.id === thisDevice) ? (
          <div className="row">
            <button type="button" onClick={() => void api.testPush().then(() => setStatus("Test notification sent."))}>
              Send test notification
            </button>
            <button type="button" className="secondary" onClick={() => void disable()}>
              Turn off on this device
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => void enable()}>
            Enable notifications
          </button>
        )}
        {status && <p className="muted">{status}</p>}
        <p className="muted">Notifications never include event titles, names or message content.</p>
      </section>
      <section>
        <h3>Devices</h3>
        {devices.length === 0 ? (
          <p className="muted">No devices receive notifications.</p>
        ) : (
          <ul className="devices">
            {devices.map((d) => (
              <li key={d.id}>
                {d.service}
                {d.id === thisDevice && " (this device)"} · since {d.createdAt.slice(0, 10)}{" "}
                <button type="button" className="link" onClick={() => void remove(d.id)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
