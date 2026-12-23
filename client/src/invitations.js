import { request } from "./api.js";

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

export async function resolveCode(code, signal) {
  return code.length === 6 ? request("/api/rooms/" + code, { signal }) : { id: code };
}

export async function invitationPath(input, destination) {
  const { code, mode } = invitation(input);
  const room = await resolveCode(code);
  const page = destination === "ledger" ? "ledger" : room.mode ?? mode ?? "play";
  return "/" + page + "/" + room.id;
}
