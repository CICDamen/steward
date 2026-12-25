import http from "node:http";
import net from "node:net";
import type { StewardConfig } from "@steward/config";

/** Hosts the agent may tunnel to, derived from the model auth mode (design D2). */
export function allowedHosts(model: StewardConfig["model"]): string[] {
  switch (model.auth) {
    case "oauth":
      return ["api.anthropic.com", "platform.claude.com"];
    case "api_key":
      return ["api.anthropic.com"];
    case "bedrock":
    case "vertex":
      return model.providerHosts.map((h) => h.toLowerCase());
  }
}

export interface ProxyOptions {
  allow: readonly string[];
  /** Called for every refused attempt (audited by the caller). */
  onRefused: (target: string, reason: "host_not_allowed" | "port_not_allowed" | "not_connect" | "bad_target") => void;
  /** Opens the upstream connection; injectable for tests. */
  connect?: (host: string, port: number) => net.Socket;
}

function parseTarget(target: string | undefined): { host: string; port: number } | null {
  if (!target) return null;
  const m = /^([A-Za-z0-9.-]+):(\d{1,5})$/.exec(target);
  if (!m) return null; // rejects IPv6 literals, userinfo, paths
  const port = Number(m[2]);
  if (port < 1 || port > 65535) return null;
  return { host: m[1]!.toLowerCase().replace(/\.$/, ""), port };
}

/** HTTPS CONNECT proxy that only tunnels to allowlisted hosts on port 443. TLS is not inspected. */
export function createEgressProxy(opts: ProxyOptions): http.Server {
  const allow = new Set(opts.allow.map((h) => h.toLowerCase()));
  const connect = opts.connect ?? ((host: string, port: number) => net.connect({ host, port }));
  const server = http.createServer((req, res) => {
    opts.onRefused(String(req.headers.host ?? req.url ?? "").slice(0, 255), "not_connect");
    res.writeHead(405, { "content-type": "text/plain" }).end("only CONNECT is supported\n");
  });

  server.on("connect", (req: http.IncomingMessage, client: net.Socket, head: Buffer) => {
    client.on("error", () => client.destroy());
    const t = parseTarget(req.url);
    const refuse = (reason: Parameters<ProxyOptions["onRefused"]>[1]) => {
      opts.onRefused(String(req.url ?? "").slice(0, 255), reason);
      client.end("HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\n\r\n");
    };
    if (!t) return refuse("bad_target");
    if (t.port !== 443) return refuse("port_not_allowed");
    if (!allow.has(t.host)) return refuse("host_not_allowed");

    const upstream = connect(t.host, t.port);
    upstream.once("connect", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on("error", () => {
      if (client.writable) client.end("HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\n\r\n");
      upstream.destroy();
    });
    client.on("close", () => upstream.destroy());
  });
  return server;
}
