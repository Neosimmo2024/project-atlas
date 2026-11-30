# Préparation automatique des brouillons — 30 novembre 2026

L’utilisateur a choisi la préparation automatique avec validation humaine obligatoire. Aucune autorisation d’envoi autonome n’est donnée à ce module.

Le worker IMAP existant préparait déjà des suggestions générales à l’import. Un traitement séparé améliore ces brouillons sans déplacer ni redéployer les cron d’envoi, d’import ou de SMS. Il s’exécute toutes les cinq minutes, même si le navigateur est fermé, sur un déploiement immuable du projet de messagerie. Le délai de relève IMAP existant s’ajoute à ces cinq minutes.

La route POST `/api/internal/mailbox/prepare-drafts` vérifie le secret cron existant via la fonction serveur Supabase. Elle ignore tout corps de requête. Elle ne peut sélectionner d’autre tenant que NEOS IMMO, changer le destinataire ou appeler un transport d’envoi. Les retours contiennent uniquement des compteurs, dont `sent: 0`.

Chaque brouillon est rapproché du journal entrant et du destinataire de l’envoi original, avec les mêmes vérifications que la réponse manuelle. Le texte utilisé vient du journal entrant. Les citations sont écartées avant analyse. Les modèles distinguent collaboration, réserve sur l’équipe, report, rémunération, équipe, outils, locaux et rendez-vous. Il s’agit de règles locales explicites, pas d’un appel à un modèle externe. Aucun abonnement ni secret IA supplémentaire n’est requis. Aucun tarif non confirmé, créneau accepté, rattachement ou engagement contractuel n’est inventé. Les cas non reconnus gardent une proposition générale à adapter par l’utilisateur.

Les tâches closes, oppositions, messages automatiques, contacts non autorisés et séquences encore actives sont exclus. L’opposition est également vérifiée par le service de réponse manuelle. Le traitement ne réactive ni ne programme aucune campagne. Les erreurs de lecture des preuves sont retentées au passage suivant et remontées par compteur.

Seuls un champ vide non relu ou le texte exactement produit par l’ancien générateur, à révision zéro, peuvent être remplacés. Les brouillons retouchés, même vidés volontairement, et tous les états d’envoi sont conservés. La prise atomique compare la totalité des métadonnées, `updated_at`, l’état ouvert et l’absence de suppression. Une collision laisse la modification concurrente intacte. Le nouveau brouillon reçoit une révision et une provenance horodatée ; il n’est jamais marqué relu ni approuvé.

L’interface lit la provenance via la fiche autorisée, affiche « brouillon préparé automatiquement » et maintient l’aperçu, la case de confirmation et le clic d’envoi. Le service de réponse est repointé sur le même nouveau déploiement pour bénéficier du contrôle d’opposition renforcé. Aucun e-mail réel n’est nécessaire pour vérifier la préparation.

## Activation et vérification

1. Lancer unitaires, lint, typage, compilation et CI complète ; relire la PR avant fusion.
2. Déployer le commit testé sur le projet de messagerie, relever son URL immuable et vérifier qu’un appel sans secret reçoit 401.
3. Exécuter `supabase/cron/automatic-reply-drafts.sql` avec la variable psql `reply_service_origin` définie sur cette URL. Le secret reste dans Vault ; ne jamais le copier dans le fichier, le navigateur ou les logs.
4. Contrôler la réponse `net._http_response`, les métadonnées des tâches admissibles et l’absence de nouvel envoi. Rejouer : aucun brouillon ne doit être réécrit.
5. Mettre `ATLAS_REPLY_SERVICE_URL` à la nouvelle URL et déployer l’interface principale. Contrôler le brouillon, l’aperçu et le bouton d’envoi désactivé avant validation.

Repli : désactiver uniquement le cron `atlas-automatic-reply-drafts` et remettre l’ancienne URL du service de réponse. Les brouillons déjà conservés restent modifiables. Les trois cron de campagnes, boîte mail et SMS restent inchangés.
