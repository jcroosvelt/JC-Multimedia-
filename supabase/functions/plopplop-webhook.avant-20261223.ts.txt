import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

// Reçoit les notifications automatiques (webhooks) de PLOP PLOP dès
// qu'un paiement change de statut, vérifie leur authenticité via la
// signature HMAC-SHA256, puis met à jour le paiement correspondant.
// verify_jwt est désactivé car PLOP PLOP ne peut pas fournir de jeton
// Supabase — l'authenticité est garantie par la signature HMAC ci-dessous.
//
// Le rapprochement se fait par payments.reference (référence unique de
// CETTE tentative de paiement, pas le code de commande) — indispensable
// pour permettre plusieurs tentatives sur une même commande (réessai
// après échec/annulation) sans collision de référence côté PLOP PLOP.

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLIENT_SECRET = Deno.env.get("PLOPPLOP_CLIENT_SECRET");

async function verifySignature(rawBody: string, signatureHeader: string | null, secret: string): Promise<boolean> {
  if (!signatureHeader || !secret) return false;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(rawBody));
  const hex = Array.from(new Uint8Array(sigBuf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  const expected = "sha256=" + hex;
  if (expected.length !== signatureHeader.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signatureHeader.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const rawBody = await req.text();
  const signature = req.headers.get("x-webhook-signature");

  if (CLIENT_SECRET) {
    const valid = await verifySignature(rawBody, signature, CLIENT_SECRET);
    if (!valid) return new Response("Signature invalide", { status: 401 });
  } else {
    console.warn("PLOPPLOP_CLIENT_SECRET non configuré — webhook reçu mais ignoré par sécurité.");
    return new Response("OK (non configuré)", { status: 200 });
  }

  let payload: any;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new Response("JSON invalide", { status: 400 });
  }

  const { event, transaction } = payload || {};
  if (event !== "transaction.status_changed" || !transaction) {
    return new Response("OK", { status: 200 });
  }

  const reference = transaction.reference_id;
  const newStatus = transaction.new_status;
  const transactionId = transaction.transaction_id;

  if (!reference) return new Response("OK (incomplet)", { status: 200 });

  const mappedStatus = newStatus === "ok" ? "Confirmé" : newStatus === "failed" ? "Refusé" : "En attente";

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  await supabase.from("payments").update({
    status: mappedStatus,
    comment: transactionId ? `PLOP PLOP tx: ${transactionId}` : null,
    updated_at: new Date().toISOString()
  }).eq("reference", reference);

  return new Response("OK", { status: 200 });
});
