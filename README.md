# Atlas du GEO de Julien Gourdon · serveur MCP

Ce serveur permet à un assistant de rechercher une notion du Generative Engine Optimization, de lire sa fiche sourcée et d’explorer ses relations dans l’Atlas. Il expose trois outils en lecture seule. [Parcourir l’Atlas](https://julien-gourdon.fr/atlas-geo) · [Hub MCP de Julien Gourdon](https://julien-gourdon.fr/mcp)

## Connecter un client

Dans un client MCP, ajouter un serveur distant utilisant le transport **Streamable HTTP**. Choisir **Aucune** pour l’authentification et saisir cette adresse.

```text
https://oracle.julien-gourdon.fr/mcp
```

Le manifeste décrit l’adresse de connexion, le transport et les outils disponibles. [Consulter le manifeste JSON](https://oracle.julien-gourdon.fr/.well-known/mcp.json)

Sur la page de l’Atlas, un navigateur compatible WebMCP peut aussi appeler ces outils. La page effectue ses requêtes sur sa propre origine, à l’adresse `https://julien-gourdon.fr/atlas-geo/api/mcp`. Cette route HTTPS exacte est servie par le même Worker. [Guide de connexion dans l’Atlas](https://julien-gourdon.fr/atlas-geo#mcp)

## Interroger l’Atlas

| Outil | Exemple d’arguments | Résultat |
| --- | --- | --- |
| `search_geo_concepts` | `{"query":"Schema.org","limit":3}` | Recherche par nom, alias ou mots de la définition. Avec `{}`, la première page donne aussi les identifiants de famille pour le filtre `category`. |
| `lookup_geo_concept` | `{"slug":"schema-org"}` | Fiche avec définition, conseils et sources. Le niveau de preuve et les identifiants d’entité sont fournis lorsqu’ils figurent dans la fiche. |
| `get_geo_relations` | `{"slug":"schema-org","direction":"out"}` | Relations sortantes avec leur libellé, leur type, leur statut et les deux fiches concernées. Les directions acceptées sont `in`, `out` et `both`. |

On peut demander à son assistant « Lis la fiche Schema.org de l’Atlas du GEO. Quel niveau de preuve indique-t-elle pour l’effet du balisage sur les citations IA ? Donne-moi la source. » Le client utilise `lookup_geo_concept` avec le slug `schema-org`. La réponse contient le niveau de preuve renseigné par l’auteur et l’URL canonique à citer. [Voir la fiche Schema.org](https://julien-gourdon.fr/atlas-geo/schema-org)

Pour paginer la recherche ou les relations, passer `limit` (de 1 à 25) et `offset`. La valeur `next_offset` indique l’offset suivant et vaut `null` à la fin.

## Source et attribution

Le Worker lit le catalogue public de l’Atlas et garde chaque édition en mémoire pendant cinq minutes. Le bloc `_attribution` fournit l’auteur, l’URL canonique, la date et la version de l’édition. Le champ `reviewed_at` d’une fiche indique sa date de révision. Pour citer une fiche, reprendre son URL canonique et son niveau de preuve. [Consulter le catalogue source](https://julien-gourdon.fr/atlas-geo/data.json)

## Développement

Avec Node.js 22.14 ou plus récent et npm, exécuter depuis la racine du dépôt.

```sh
npm ci
npm test
npm run typecheck
npm run build
npm run dev
```

La commande `build` simule le déploiement. Une fois le serveur local démarré, connecter le client à `http://localhost:8787/mcp`. Le catalogue reste fourni par le site public.

Pour héberger une copie, choisir son propre nom de Worker et configurer son domaine MCP dans `wrangler.jsonc`. Pour proposer le pont WebMCP sur un site, adapter aussi la route HTTPS exacte du pont et le nom de sa zone Cloudflare. Dans `src/index.ts`, donner à `publicHost` le domaine du serveur MCP et à `siteHost` celui du site qui appelle le pont. Une fois connecté à son compte Cloudflare avec Wrangler, lancer `npm run deploy`.

## Licence

Le code du serveur est disponible sous [licence MIT](LICENSE). Le contenu éditorial du catalogue et les sources citées conservent leurs conditions de réutilisation respectives.
