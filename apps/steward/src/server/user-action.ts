// Proof that code runs inside a route handler for one of my requests (design D3). Creating a gateway
// approval needs one. Only route handlers import this module: approvals.test.ts fails if the scheduler,
// planner, sync or capture code reaches it through any import.
import type { Context } from "hono";

declare const userActionBrand: unique symbol;

export type UserAction = { readonly request: Request; readonly [userActionBrand]: true };

/** The request I made, as a UserAction. A read (GET or HEAD) is never an approval. */
export function userAction(c: Context): UserAction {
  const method = c.req.method.toUpperCase();
  if (method === "GET" || method === "HEAD") throw new Error("an approval comes only from a request that changes something");
  return { request: c.req.raw } as UserAction;
}
