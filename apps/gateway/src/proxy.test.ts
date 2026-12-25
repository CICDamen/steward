import { parseConfig } from "@steward/config";
import type { Server } from "node:http";
import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { allowedHosts, createEgressProxy } from "./proxy.js";

const gatewayCfg = { url: "http://gateway:8080", proxyUrl: "http://gateway:3128" };
const servers: { close: (cb?: () => void) => unknown }[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
});

async function listen<T extends net.Server | Server>(s: T): Promise<number> {
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  return (s.address() as net.AddressInfo).port;
}

/** Sends a CONNECT and returns the status line plus a socket for the tunnel. */
function connectVia(proxyPort: number, target: string): Promise<{ status: string; socket: net.Socket }> {
  return new Promise((resolve, reject) => {
    const s = net.connect(proxyPort, "127.0.0.1", () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    let buf = "";
    s.on("data", function onData(d) {
      buf += d.toString("latin1");
      const end = buf.indexOf("\r\n\r\n");
      if (end >= 0) {
        s.off("data", onData);
        resolve({ status: buf.split("\r\n")[0]!, socket: s });
      }
    });
    s.on("error", reject);
  });
}

async function startProxy(allow: string[]) {
  const refused: { target: string; reason: string }[] = [];
  // Stand-in for the internet: an echo server; the proxy's connector routes every allowed host to it.
  const echoPort = await listen(net.createServer((sock) => sock.pipe(sock)));
  const proxy = createEgressProxy({
    allow,
    onRefused: (target, reason) => refused.push({ target, reason }),
    connect: () => net.connect(echoPort, "127.0.0.1"),
  });
  return { port: await listen(proxy), refused };
}

describe("egress proxy", () => {
  it("tunnels to an allowed host on 443", async () => {
    const { port, refused } = await startProxy(["api.anthropic.com"]);
    const { status, socket } = await connectVia(port, "api.anthropic.com:443");
    expect(status).toBe("HTTP/1.1 200 Connection Established");
    const echoed = new Promise<string>((r) => socket.once("data", (d) => r(d.toString())));
    socket.write("ping");
    expect(await echoed).toBe("ping");
    socket.destroy();
    expect(refused).toEqual([]);
  });

  it("refuses a host that is not allowed, and reports it", async () => {
    const { port, refused } = await startProxy(["api.anthropic.com"]);
    const { status, socket } = await connectVia(port, "evil.example.com:443");
    expect(status).toBe("HTTP/1.1 403 Forbidden");
    socket.destroy();
    expect(refused).toEqual([{ target: "evil.example.com:443", reason: "host_not_allowed" }]);
  });

  it("refuses any port other than 443", async () => {
    const { port, refused } = await startProxy(["api.anthropic.com"]);
    const { status, socket } = await connectVia(port, "api.anthropic.com:80");
    expect(status).toBe("HTTP/1.1 403 Forbidden");
    socket.destroy();
    expect(refused).toEqual([{ target: "api.anthropic.com:80", reason: "port_not_allowed" }]);
  });

  it("refuses IP literals and plain HTTP requests", async () => {
    const { port, refused } = await startProxy(["api.anthropic.com"]);
    const ip = await connectVia(port, "[2001:db8::1]:443");
    expect(ip.status).toBe("HTTP/1.1 403 Forbidden");
    ip.socket.destroy();
    const res = await fetch(`http://127.0.0.1:${port}/`, { headers: { host: "api.anthropic.com" } });
    expect(res.status).toBe(405);
    expect(refused.map((r) => r.reason)).toEqual(["bad_target", "not_connect"]);
  });

  it("matches hosts case-insensitively", async () => {
    const { port } = await startProxy(["api.anthropic.com"]);
    const { status, socket } = await connectVia(port, "API.Anthropic.COM:443");
    expect(status).toBe("HTTP/1.1 200 Connection Established");
    socket.destroy();
  });
});

describe("allowlist per auth mode", () => {
  it("adds platform.claude.com only in oauth mode", () => {
    expect(allowedHosts(parseConfig({ gateway: gatewayCfg, model: { auth: "oauth" } }).model)).toEqual([
      "api.anthropic.com",
      "platform.claude.com",
    ]);
    expect(allowedHosts(parseConfig({ gateway: gatewayCfg, model: { auth: "api_key" } }).model)).toEqual([
      "api.anthropic.com",
    ]);
  });

  it("uses the configured provider hosts for bedrock and vertex", () => {
    const cfg = parseConfig({
      gateway: gatewayCfg,
      model: { auth: "bedrock", providerHosts: ["bedrock-runtime.eu-central-1.amazonaws.com"] },
    });
    expect(allowedHosts(cfg.model)).toEqual(["bedrock-runtime.eu-central-1.amazonaws.com"]);
  });
});
