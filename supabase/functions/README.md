# Fonctions Edge de paiement

`plopplop-webhook/index.ts` et `verify-payment/index.ts` : versions **en service**
(version d'origine, remise le 23/12/2026 à la demande de Joseph).

Les fichiers `*.durcie.ts.txt` sont les versions renforcées, **non en service**.
Elles ont été actives quelques minutes le 23/12/2026, sans aucun paiement réel.
Ce qu'elles ajoutent :

## plopplop-webhook
- Ne rétrograde jamais un paiement déjà « Confirmé » (un webhook « failed » rejoué
  ou arrivé en retard ne peut plus annuler un paiement confirmé).
- Si PLOP PLOP envoie un montant (`amount` ou `montant`) qui ne correspond pas au
  montant attendu en base, le paiement n'est PAS confirmé ; une note « À vérifier » s'affiche
  sur la commande dans l'admin.

## verify-payment
- CORS limité au site (plus de `*`).
- Format de la référence validé (évite d'utiliser la fonction comme relais ouvert
  vers l'API du fournisseur avec n'importe quelle valeur).

Déploiement : Supabase > Edge Functions > (fonction) > coller le code, ou
`supabase functions deploy <nom> --no-verify-jwt`.
