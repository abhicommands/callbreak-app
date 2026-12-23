import { request } from "./api.js";

export function invitation(input) {
  const text = input.trim();
  const digits = text.replace(/[\s-]/g, "");
  if (/^\d{6}$/.test(digits)) return { code: digits };
  try {
    // Ignore the pasted origin. The room code is always used on this site.
    const url = new URL(text, "https://local.invalid");
    const match = url.pathname.match(/^\/(?:ledger|group|play)\/(\d{6})\/?$/i);
    if (match && /^https?:$/.test(url.protocol)) return { code: match[1] };
  } catch { /* Invalid invitations share one message. */ }
  throw new Error("Enter a six-digit room code or an invite link.");
}

export function roomPath(page, code) {
  return "/" + page + "/" + code;
}

export async function invitationPath(input, destination) {
  const { code } = invitation(input);
  const { mode } = await request("/api/rooms/" + code);
  return roomPath(destination ?? mode, code);
}
