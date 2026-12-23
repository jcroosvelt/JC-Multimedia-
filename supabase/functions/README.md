# Fonctions Edge durcies (en service depuis le 23/12/2026)

plopplop-webhook v7 et verify-payment v6. Testées en simulation et appelées en
ligne ; le premier paiement réel après activation reste à vérifier.
Retour arrière : redéployer les fichiers `*.avant-20261223.ts.txt` de ce dossier.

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
