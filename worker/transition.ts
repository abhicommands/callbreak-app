import { DurableObject } from "cloudflare:workers";
export { default, GameRoom, RoomDirectory } from "./index";

// Keep the retired namespace unbound while verifying the production switch.
export class RoomLedger extends DurableObject {
  async fetch() {
    return new Response("This table was reset.", { status: 410 });
  }
}
