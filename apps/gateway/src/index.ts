import { serve } from "@hono/node-server";
import { ConfigError, loadConfig } from "@steward/config";
import { createApp } from "./app.js";
import { audit, openDb } from "./db.js";
import { APPROVAL_MISSING, createExecutor } from "./executor.js";
import { createPushService } from "./push.js";
import { allowedHosts, createEgressProxy } from "./proxy.js";
import { ToolRegistry, agentTools } from "./registry.js";
import { readAppToken, readSecrets } from "./secrets.js";
import { buildTools } from "./tools/index.js";
import { ATLAS_CREDENTIAL_VAR, type AtlasSecret, AtlasSecretError, parseAtlasSecret } from "./atlas/credential.js";
import { sendNotification } from "web-push";

const VERSION = process.env.STEWARD_VERSION ?? "0.1.0";

function main(): void {
  let config;
  try {
    config = loadConfig();
  } catch (e) {
    console.error(e instanceof ConfigError ? e.message : `cannot load config: ${String(e)}`);
    process.exit(1);
  }
  const { secrets, missing } = readSecrets();
  const appToken = readAppToken(config.timeBlocks.enabled || config.atlas.enabled);
  if (appToken.problem) missing.push(appToken.problem);
  const db = openDb(process.env.GATEWAY_DB ?? "/data/gateway.db");
  // A broken Atlas Secret leaves the gateway ready: the Atlas tools then answer auth_expired.
  let atlasSecret: AtlasSecret | undefined;
  try {
    atlasSecret = parseAtlasSecret(process.env[ATLAS_CREDENTIAL_VAR]);
  } catch (e) {
    if (!(e instanceof AtlasSecretError)) throw e;
    console.error(e.message);
  }
  const tools = buildTools(config, secrets, db, atlasSecret);
  const registry = new ToolRegistry(agentTools(tools));
  const executor = createExecutor({ db, registry });
  const fullRegistry = new ToolRegistry(tools);

  const { vapidPublicKey, vapidPrivateKey, vapidSubject } = secrets;
  const push =
    vapidPublicKey && vapidPrivateKey && vapidSubject
      ? {
          publicKey: vapidPublicKey,
          service: createPushService({
            db,
            sender: (sub, payload) =>
              sendNotification(sub, payload, {
                vapidDetails: { subject: vapidSubject, publicKey: vapidPublicKey, privateKey: vapidPrivateKey },
                TTL: 4 * 3600,
                timeout: 10_000,
              }),
          }),
        }
      : undefined;

  const app = createApp({
    push,
    db,
    registry,
    executor,
    // Without a caller token every MCP request is rejected (and readiness fails).
    callerToken: secrets.callerToken ?? crypto.randomUUID(),
    appOnly: appToken.token
      ? {
          registry: fullRegistry,
          executor: createExecutor({ db, registry: fullRegistry, needsApprovalMessage: APPROVAL_MISSING }),
          token: appToken.token,
          approvalTtlMs: config.approvals.ttlSeconds * 1000,
        }
      : undefined,
    version: VERSION,
    readinessProblems: () => [...missing],
  });
  serve({ fetch: app.fetch, port: Number(process.env.PORT ?? 8080), hostname: "0.0.0.0" }, (info) =>
    console.log(`gateway listening on :${info.port}`),
  );

  const allow = allowedHosts(config.model);
  createEgressProxy({
    allow,
    onRefused: (target, reason) => audit(db, { kind: "egress_refused", decision: "reject", reason, detail: target }),
  }).listen(Number(process.env.PROXY_PORT ?? 3128), "0.0.0.0", () =>
    console.log(`egress proxy on :${process.env.PROXY_PORT ?? 3128}, allow: ${allow.join(", ")}`),
  );
  if (missing.length > 0) console.error(`not ready, missing settings: ${missing.join(", ")}`);
}

main();
