// Supabase Edge Function: send-push
//
// Called by the `notifications_push_trigger` trigger (see
// supabase/migrations/20260730120000_push_tokens.sql) whenever a row is
// inserted into `public.notifications`. Looks up every device token
// registered for that user in `push_tokens` and sends an APNs push to each.
//
// Supabase has no built-in push sender, so this talks to APNs directly using
// an APNs Auth Key (.p8, ES256) rather than a legacy certificate — one key
// covers both sandbox and production, and doesn't expire on a yearly cycle.
//
// Required secrets (set via `supabase secrets set`):
//   APNS_KEY_ID          - Key ID of the .p8 Auth Key (Apple Developer > Keys)
//   APNS_TEAM_ID         - Apple Developer Team ID
//   APNS_PRIVATE_KEY     - Full contents of the .p8 file (PEM, including
//                          the BEGIN/END PRIVATE KEY lines)
//   APNS_TOPIC           - Usually the app's bundle ID (com.bookmyclass.app)
//   APNS_ENVIRONMENT     - "sandbox" (Debug builds) or "production" (Release/
//                          TestFlight/App Store) — defaults to "sandbox" if unset,
//                          since that's correct for local development.
//
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically by
// the Supabase Functions runtime — no need to set those as secrets.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

interface NotifyRequest {
  user_id: string;
  title: string;
  body: string;
  booking_id?: string | null;
}

const APNS_HOSTS: Record<string, string> = {
  sandbox: "https://api.sandbox.push.apple.com",
  production: "https://api.push.apple.com",
};

let cachedJwt: { token: string; issuedAt: number } | null = null;

async function apnsJwt(): Promise<string> {
  const keyId = requireEnv("APNS_KEY_ID");
  const teamId = requireEnv("APNS_TEAM_ID");
  const privateKeyPem = requireEnv("APNS_PRIVATE_KEY");

  // Apple invalidates tokens older than ~60 minutes and rate-limits how
  // often a new one can be issued — reuse across invocations within the
  // same function instance for up to 50 minutes.
  const now = Math.floor(Date.now() / 1000);
  if (cachedJwt && now - cachedJwt.issuedAt < 50 * 60) {
    return cachedJwt.token;
  }

  const header = { alg: "ES256", kid: keyId };
  const claims = { iss: teamId, iat: now };
  const encoder = new TextEncoder();
  const signingInput = `${base64url(encoder.encode(JSON.stringify(header)))}.${
    base64url(encoder.encode(JSON.stringify(claims)))
  }`;

  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(privateKeyPem),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  // WebCrypto's ECDSA signature output is already the raw (r || s) format
  // JOSE/ES256 requires — no DER-to-raw conversion needed.
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    encoder.encode(signingInput),
  );

  const token = `${signingInput}.${base64url(new Uint8Array(signature))}`;
  cachedJwt = { token, issuedAt: now };
  return token;
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function pemToDer(pem: string): ArrayBuffer {
  const base64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s+/g, "");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function requireEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing required secret: ${name}`);
  return value;
}

async function sendToDevice(deviceToken: string, payload: NotifyRequest, jwt: string) {
  const environment = Deno.env.get("APNS_ENVIRONMENT") ?? "sandbox";
  const host = APNS_HOSTS[environment] ?? APNS_HOSTS.sandbox;
  const topic = requireEnv("APNS_TOPIC");

  const response = await fetch(`${host}/3/device/${deviceToken}`, {
    method: "POST",
    headers: {
      "authorization": `bearer ${jwt}`,
      "apns-topic": topic,
      "apns-push-type": "alert",
      "apns-priority": "10",
    },
    body: JSON.stringify({
      aps: { alert: { title: payload.title, body: payload.body }, sound: "default" },
      booking_id: payload.booking_id ?? null,
    }),
  });

  return { deviceToken, status: response.status, body: response.ok ? null : await response.text() };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  let payload: NotifyRequest;
  try {
    payload = await req.json();
  } catch {
    return new Response("Invalid JSON body", { status: 400 });
  }
  if (!payload.user_id || !payload.title || !payload.body) {
    return new Response("Missing user_id, title, or body", { status: 400 });
  }

  const supabaseAdmin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const { data: tokens, error } = await supabaseAdmin
    .from("push_tokens")
    .select("device_token")
    .eq("user_id", payload.user_id);

  if (error) {
    return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  }
  if (!tokens || tokens.length === 0) {
    // Not an error — the user just hasn't registered a device (or denied
    // push permission). The in-app notification row already exists regardless.
    return new Response(JSON.stringify({ sent: 0 }), { status: 200 });
  }

  const jwt = await apnsJwt();
  const results = await Promise.all(
    tokens.map((row: { device_token: string }) => sendToDevice(row.device_token, payload, jwt)),
  );

  // A 400/410 from APNs means the token is expired/invalid — drop it so
  // future sends don't keep retrying a dead device.
  const deadTokens = results.filter((r) => r.status === 400 || r.status === 410).map((r) => r.deviceToken);
  if (deadTokens.length > 0) {
    await supabaseAdmin.from("push_tokens").delete().in("device_token", deadTokens);
  }

  return new Response(JSON.stringify({ sent: results.length, results }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
