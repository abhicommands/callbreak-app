import { DurableObject } from "cloudflare:workers";
export { default, RoomDirectory, DealRoom } from "./index";

// Leave the old class unbound during the switch to the clean room store.
export class TableRoom extends DurableObject {
  async fetch() {
    return new Response("This table was reset.", { status: 410 });
  }
}
