import { DurableObject } from "cloudflare:workers";
export { default, RoomLedger, RoomDirectory } from "./index";

// Unbind both retired stores before deleting them in the next migration.
export class ClubLedger extends DurableObject {
  async fetch() {
    return new Response("This table was reset.", { status: 410 });
  }
}
export class RoomCodes extends DurableObject {}
