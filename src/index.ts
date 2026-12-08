import { createMcpHandler, McpServer, originValidationResponse } from "@modelcontextprotocol/server";
import { z } from "zod";
import { ATLAS_URL, CATALOGUE_URL, findConcept, loadAtlas, normalize, related, search } from "./atlas.ts";
import type { Atlas } from "./atlas.ts";

const name = "atlas-geo-mcp";
const title = "Atlas du GEO de Julien Gourdon";
const version = "1.0.2";
const toolNames = { search: "search_geo_concepts", lookup: "lookup_geo_concept", relations: "get_geo_relations" };
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const slug = z.string().trim().min(1).max(128).describe("Slug renvoyé par la recherche, ou geo pour la fiche centrale.");
const pagination = {
  offset: z.number().int().min(0).max(100_000).default(0),
  limit: z.number().int().min(1).max(25).default(8)
};

function reply(payload: Record<string, unknown>, isError = false) {
  return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], structuredContent: payload, isError };
}

function attributed(atlas: Atlas, data: unknown, url = ATLAS_URL, isError = false) {
  return reply({
    data,
    _attribution: {
      author: "Julien Gourdon",
      canonical_url: url,
      updated_at: atlas.meta.updated_at,
      catalogue_version: atlas.meta.version,
      citation_hint: `Julien Gourdon, Atlas du GEO, édition du ${atlas.meta.updated_at}, ${url}`
    }
  }, isError);
}

function missing(atlas: Atlas) {
  return attributed(atlas, { code: "concept_not_found", message: "Fiche inconnue. Utilisez search_geo_concepts pour trouver son slug." }, ATLAS_URL, true);
}

async function withAtlas(action: (atlas: Atlas) => ReturnType<typeof reply>) {
  let atlas: Atlas;
  try {
    atlas = await loadAtlas();
  } catch (error) {
    const reason = error instanceof z.ZodError ? "Schéma du catalogue invalide" : error instanceof Error ? error.message : "Erreur inconnue";
    console.warn("atlas_catalogue_unavailable", reason);
    return reply({
      code: "catalogue_unavailable", message: "Le catalogue public est momentanément indisponible.", source_url: CATALOGUE_URL
    }, true);
  }
  return action(atlas);
}

function createServer() {
  const server = new McpServer({ name, title, version, websiteUrl: ATLAS_URL }, {
    instructions: "Recherchez un concept, ouvrez sa fiche, puis explorez ses relations. Citez l’URL canonique de la fiche et respectez son niveau de preuve."
  });
  server.registerTool(toolNames.search, {
    title: "Rechercher dans l’Atlas du GEO",
    description: "Recherche un concept par nom, alias ou mots de la définition. Sans filtre, feuillette le catalogue et donne les familles en première page.",
    inputSchema: z.strictObject({
      query: z.string().trim().min(1).max(160)
        .refine(value => normalize(value).length > 0, "Saisissez au moins une lettre ou un chiffre.")
        .optional().describe("Nom, alias ou mots de la définition, avec au moins une lettre ou un chiffre."),
      category: z.string().trim().min(1).max(80).optional().describe("Identifiant de famille, par exemple structure."),
      ...pagination
    }),
    annotations
  }, ({ query, category, offset, limit }) => withAtlas(atlas =>
    attributed(atlas, search(atlas, query ?? "", category, offset, limit))
  ));
  server.registerTool(toolNames.lookup, {
    title: "Lire une fiche de l’Atlas du GEO",
    description: "Retourne la définition, les conseils, les sources et, selon la fiche, le niveau de preuve et les identifiants Wikidata et Google.",
    inputSchema: z.strictObject({ slug }),
    annotations
  }, ({ slug }) => withAtlas(atlas => {
    const concept = findConcept(atlas, slug);
    return concept ? attributed(atlas, concept, concept.url) : missing(atlas);
  }));
  server.registerTool(toolNames.relations, {
    title: "Explorer les relations de l’Atlas du GEO",
    description: "Donne les liens typés avec leurs deux fiches, dans le sens source → cible. Distingue les relations éditoriales et les déclarations Wikidata.",
    inputSchema: z.strictObject({ slug, direction: z.enum(["in", "out", "both"]).default("both"), ...pagination }),
    annotations
  }, ({ slug, direction, offset, limit }) => withAtlas(atlas => {
    const concept = findConcept(atlas, slug);
    return concept ? attributed(atlas, related(atlas, concept, direction, offset, limit), concept.url) : missing(atlas);
  }));
  return server;
}

const handler = createMcpHandler(createServer, { maxRequestBodySize: 64 * 1024 });
const localHosts = ["localhost", "127.0.0.1", "[::1]"];
const publicHost = "oracle.julien-gourdon.fr";
const siteHost = "julien-gourdon.fr";
const origins = [publicHost, siteHost, ...localHosts];

export default {
  async fetch(request: Request) {
    const url = new URL(request.url);
    const isAtlasBridge = url.hostname === siteHost && url.pathname === "/atlas-geo/api/mcp";
    if (!isAtlasBridge && ![publicHost, ...localHosts].includes(url.hostname)) return new Response(null, { status: 403 });
    if (url.pathname === "/" || url.pathname === "/.well-known/mcp.json") {
      if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
      const endpoint = (url.hostname === publicHost ? "https://" + publicHost : url.origin) + "/mcp";
      const manifest = {
        name, title, version, endpoint, transport: "streamable-http", authentication: "none",
        website: ATLAS_URL, documentation: ATLAS_URL + "#mcp",
        repository: { url: "https://github.com/JuJu78/julien-gourdon-oracle-mcp", source: "github" },
        tools: Object.values(toolNames)
      };
      return new Response(request.method === "HEAD" ? null : JSON.stringify(manifest), {
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" }
      });
    }
    if (url.pathname !== "/mcp" && !isAtlasBridge) return new Response(null, { status: 404 });
    const rejected = originValidationResponse(request, origins);
    if (rejected) return rejected;
    const response = request.method === "OPTIONS" ? new Response(null, { status: 204 }) : await handler.fetch(request);
    const origin = request.headers.get("Origin");
    if (!origin) return response;
    const headers = new Headers(response.headers);
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", request.headers.get("Access-Control-Request-Headers") ?? "Accept, Content-Type, MCP-Protocol-Version");
    headers.set("Access-Control-Expose-Headers", "MCP-Protocol-Version");
    headers.append("Vary", "Origin, Access-Control-Request-Headers");
    return new Response(response.body, { status: response.status, headers });
  }
} satisfies ExportedHandler;
