import "jsr:@supabase/functions-js/edge-runtime.d.ts";

// Vérifie le statut d'un paiement PLOP PLOP pour la page de retour.
// Appelé depuis le navigateur du client ; fait l'appel vers PLOP PLOP
// de serveur à serveur (évite tout problème de CORS), et ne renvoie
// que le strict nécessaire à l'affichage (jamais de secret).
// verify_jwt désactivé : c'est une simple consultation publique de
// statut de commande (même logique que /suivi), appelée directement
// depuis le navigateur du client sans session Supabase.

const CLIENT_ID = Deno.env.get("PLOPPLOP_CLIENT_ID");

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const url = new URL(req.url);
  const reference = url.searchParams.get("reference");

  if (!reference || !CLIENT_ID) {
    return new Response(JSON.stringify({ status: false, message: "not_configured" }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  }

  try {
    const resp = await fetch("https://plopplop.solutionip.app/api/paiement-verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: CLIENT_ID, refference_id: reference })
    });
    const data = await resp.json();
    return new Response(JSON.stringify({
      status: !!data.status,
      trans_status: data.trans_status || null,
      montant: data.montant || null,
      method: data.method || null
    }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (e) {
    return new Response(JSON.stringify({ status: false, message: "verify_failed" }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  }
});
