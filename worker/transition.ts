import { DurableObject } from "cloudflare:workers";

export { default, TableLedger } from "./index";

// Leave the old class unbound for one release before removing its namespace.
export class GameLedger extends DurableObject {
  async fetch() {
    return new Response("This table was reset.", { status: 410 });
  }
}
