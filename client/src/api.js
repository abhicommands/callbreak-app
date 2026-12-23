export const ledgerPath = (id) => `/api/ledger/${id}`;
export const editorStorageKey = (id) => `callbreak:editor:${id}`;

export function randomHex(length) {
  return Array.from(crypto.getRandomValues(new Uint8Array(length)),
    (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function request(path, { token, body, key, signal } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (key) headers["Idempotency-Key"] = key;
  if (body) headers["Content-Type"] = "application/json";
  const options = { method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body), signal };
  let response;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      response = await fetch(path, options);
      if (!key || ![502, 503, 504].includes(response.status) || attempt === 1) break;
    } catch (error) {
      if (!key || attempt === 1 || signal?.aborted) throw error;
    }
  }
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || "Ledger request failed.");
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return data;
}

// Keep the private credential and request key stable if a phone retries
// after losing the setup response. Only the server chooses the room number.
export function roomSetup(kind, body) {
  const token = randomHex(32);
  const key = crypto.randomUUID();
  return {
    token,
    submit: () => request(`/api/${kind}/setup`, { token, key, body }),
  };
}
