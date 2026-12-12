import { DurableObject } from "cloudflare:workers";

export { default, CallbreakLedger } from "./index";

// Keep the retired class exported for one deployment with no binding.
// All new requests already use the fresh CallbreakLedger namespace.
export class Ledger extends DurableObject {
  async fetch() {
    return new Response("This table was reset.", { status: 410 });
  }
}
