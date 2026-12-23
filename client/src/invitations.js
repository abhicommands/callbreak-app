import { ledgerPath, request } from "./api.js";

export function invitation(input) {
  const text = input.trim();
  const digits = text.replace(/[\s-]/g, "");
  if (/^\d{6}$/.test(digits)) return { code: digits };
  if (/^[a-f0-9]{32}$/i.test(text)) return { code: text.toLowerCase() };
  try {
    // Only use the identifier. Never send a request to a pasted origin.
    const url = new URL(text, "https://local.invalid");
    const match = url.pathname.match(/^\/(ledger|group|play)\/(\d{6}|[a-f0-9]{32})\/?$/i);
    if (match && /^https?:$/.test(url.protocol)) {
      return { code: match[2].toLowerCase(), mode: match[1].toLowerCase() === "play" ? "play" : "ledger" };
    }
  } catch { /* Invalid invitations share one message. */ }
  throw new Error("Enter a six-digit room code or an invite link.");
}

// Only public routing data lives here. Seat and editor tokens always use
// the permanent ID, so they stay with their original group after a reset.
const ids = new Map();
const codes = new Map();

function remember(id, code) {
  ids.set(code, id);
  codes.set(id, code);
}

export function roomPath(page, id) {
  return "/" + page + "/" + (codes.get(id) ?? id);
}

export function knownRoom(code) {
  return ids.get(code);
}

export async function roomCode(id, signal) {
  if (codes.has(id)) return codes.get(id);
  const { code } = await request(ledgerPath(id) + "/code", { signal });
  remember(id, code);
  return code;
}

export async function resolveCode(code, signal) {
  if (code.length !== 6) return { id: code };
  const room = await request("/api/rooms/" + code, { signal });
  remember(room.id, code);
  return room;
}

export async function invitationPath(input, destination) {
  const { code, mode } = invitation(input);
  const room = await resolveCode(code);
  const page = destination === "ledger" ? "ledger" : room.mode ?? mode ?? "play";
  return roomPath(page, room.id);
}
