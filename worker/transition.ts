import { DurableObject } from "cloudflare:workers";
export { default, MatchLedger } from "./index";

// Keep the previous class unbound until the fresh production binding is verified.
export class GroupLedger extends DurableObject {
  async fetch() {
    return new Response("This table was reset.", { status: 410 });
  }
}
