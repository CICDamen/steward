import { useEffect, useState } from "react";
import { api } from "../api.js";
import { session, signOut } from "../auth.js";
import { openShortcutHelp } from "../shortcuts.js";
import type { Device } from "../types.js";
import { LargeTitle } from "../topbar.js";

const DEVICE_KEY = "steward.pushDeviceId";

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** What to tell the user when a settings action fails; the raw error goes to the console. */
export const FAILURES = {
  load: "Couldn't load your devices. Check your connection and try again.",
  enable: "Couldn't turn on notifications. Try again in a moment.",
  test: "Couldn't send a test notification. Try again in a moment.",
  disable: "Couldn't turn off notifications on this device. Try again in a moment.",
  remove: "Couldn't remove that device. Try again in a moment.",
} as const;

function report(action: keyof typeof FAILURES, e: unknown): string {
  console.warn(`settings ${action} failed:`, e);
  return FAILURES[action];
}

export function DeviceList({
  devices,
  thisDevice,
  loadFailed,
  onRetry,
  onRemove,
}: {
  devices: Device[];
  thisDevice: string | null;
  loadFailed: boolean;
  onRetry: () => void;
  onRemove: (id: string) => void;
}) {
  if (loadFailed)
    return (
      <div className="notice" role="alert">
        <p>{FAILURES.load}</p>
        <button type="button" className="secondary" onClick={onRetry}>
          Try again
        </button>
      </div>
    );
  if (devices.length === 0) return <p className="muted">No devices receive notifications.</p>;
  return (
    <ul className="devices">
      {devices.map((d) => (
        <li key={d.id}>
          {d.service}
          {d.id === thisDevice && " (this device)"} · since {d.createdAt.slice(0, 10)}{" "}
          <button type="button" className="link" onClick={() => onRemove(d.id)}>
            Remove
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Where to find the keyboard shortcuts without knowing `?`. */
export function ShortcutsSection({ onOpen = openShortcutHelp }: { onOpen?: () => void }) {
  return (
    <section>
      <h3>Keyboard</h3>
      <button type="button" className="secondary" onClick={onOpen}>
        Keyboard shortcuts
      </button>
      <p className="muted">
        Press <kbd>?</kbd> anywhere to see them.
      </p>
    </section>
  );
}

/** Takes everything steward planned out of my calendar. */
export function TimeBlocksSection({ upcoming, onRemove }: { upcoming: number; onRemove: () => Promise<unknown> }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "failed">("idle");
  const remove = () => {
    if (!confirm("Remove all future time blocks from your calendar? Your other events stay.")) return;
    setState("busy");
    onRemove().then(
      () => setState("done"),
      () => setState("failed"),
    );
  };
  return (
    <section>
      <h3>Time blocks</h3>
      {state === "done" || (upcoming === 0 && state === "idle") ? (
        <p className="muted" role="status">
          steward has no future time blocks in your calendar.
        </p>
      ) : (
        <button type="button" className="secondary" disabled={state === "busy"} onClick={remove}>
          Remove all future blocks
        </button>
      )}
      {state === "failed" && (
        <p className="notice" role="alert">
          Not every block could be removed. steward tries again at the next check.
        </p>
      )}
      <p className="muted">This also switches off "Block time" for their tasks.</p>
    </section>
  );
}

/** Sign-out for this device; shown only when the app has a password. */
export function SessionSection({ onSignOut = signOut }: { onSignOut?: () => void }) {
  const [required, setRequired] = useState(false);
  useEffect(() => {
    session()
      .then((s) => setRequired(s.required))
      .catch(() => {});
  }, []);
  if (!required) return null;
  return (
    <section>
      <h3>Session</h3>
      <button type="button" className="secondary" onClick={onSignOut}>
        Sign out
      </button>
      <p className="muted">Signing out here leaves your other devices signed in.</p>
    </section>
  );
}

export function Settings() {
  const [blocks, setBlocks] = useState<{ enabled: boolean; upcoming: number } | null>(null);
  useEffect(() => {
    api.timeBlocks().then(setBlocks, () => {});
  }, []);
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const [devices, setDevices] = useState<Device[]>([]);
  const [thisDevice, setThisDevice] = useState<string | null>(() => localStorage.getItem(DEVICE_KEY));
  const [status, setStatus] = useState<{ text: string; failed?: boolean } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const fail = (action: keyof typeof FAILURES, e: unknown) => setStatus({ text: report(action, e), failed: true });

  const refresh = () =>
    api
      .devices()
      .then((r) => {
        setDevices(r.devices);
        setLoadFailed(false);
      })
      .catch((e: unknown) => {
        report("load", e);
        setLoadFailed(true);
      });
  useEffect(() => {
    void refresh();
  }, []);

  const enable = async () => {
    setStatus(null);
    try {
      if ((await Notification.requestPermission()) !== "granted")
        return setStatus({ text: "Notifications are blocked for this app. Allow them in your browser or system settings.", failed: true });
      const reg = await navigator.serviceWorker.ready;
      const { publicKey } = await api.vapidKey();
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
      const { device } = await api.addDevice(sub.toJSON());
      localStorage.setItem(DEVICE_KEY, device.id);
      setThisDevice(device.id);
      setStatus({ text: "Notifications are on for this device." });
      await refresh();
    } catch (e) {
      fail("enable", e);
    }
  };

  const test = async () => {
    setStatus(null);
    try {
      await api.testPush();
      setStatus({ text: "Test notification sent." });
    } catch (e) {
      fail("test", e);
    }
  };

  const disable = async () => {
    setStatus(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      await (await reg.pushManager.getSubscription())?.unsubscribe();
      if (thisDevice) await api.removeDevice(thisDevice);
      localStorage.removeItem(DEVICE_KEY);
      setThisDevice(null);
      setStatus({ text: "Notifications are off for this device." });
    } catch (e) {
      fail("disable", e);
    }
    await refresh();
  };

  const remove = async (id: string) => {
    setStatus(null);
    try {
      await api.removeDevice(id);
      if (id === thisDevice) {
        localStorage.removeItem(DEVICE_KEY);
        setThisDevice(null);
      }
    } catch (e) {
      fail("remove", e);
    }
    await refresh();
  };

  return (
    <div className="page">
      <LargeTitle>Settings</LargeTitle>
      <section>
        <h3>Notifications</h3>
        {!supported ? (
          <p className="muted">This browser can't receive notifications. On iPhone, add steward to the Home Screen first.</p>
        ) : thisDevice && devices.some((d) => d.id === thisDevice) ? (
          <div className="row">
            <button type="button" onClick={() => void test()}>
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
        {status && (
          <p className={status.failed ? "notice" : "muted"} role={status.failed ? "alert" : "status"}>
            {status.text}
          </p>
        )}
        <p className="muted">Notifications never include event titles, names or message content.</p>
      </section>
      <section>
        <h3>Devices</h3>
        <DeviceList devices={devices} thisDevice={thisDevice} loadFailed={loadFailed} onRetry={() => void refresh()} onRemove={(id) => void remove(id)} />
      </section>
      {blocks?.enabled && <TimeBlocksSection upcoming={blocks.upcoming} onRemove={api.removeTimeBlocks} />}
      <ShortcutsSection />
      <SessionSection />
    </div>
  );
}
