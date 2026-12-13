import { DurableObject } from "cloudflare:workers";

export { default, GameLedger } from "./index";

// Keep the previous class exported but unbound until the new production
// namespace is live. No traffic or new tables go to the old namespace.
export class CallbreakLedger extends DurableObject {
  async fetch() {
    return new Response("This table was reset.", { status: 410 });
  }
}
