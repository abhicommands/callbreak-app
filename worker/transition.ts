import { DurableObject } from "cloudflare:workers";
export { default, ClubLedger, RoomCodes } from "./index";

// Isolate the previous store while the production reset is verified.
export class SessionLedger extends DurableObject {
  async fetch() {
    return new Response("This table was reset.", { status: 410 });
  }
}
