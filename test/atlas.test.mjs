import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "../src/index.ts";
import { ATLAS_URL, CATALOGUE_URL } from "../src/atlas.ts";

const endpoint = "https://oracle.julien-gourdon.fr/mcp";
const edition = "2026-12-07";
function concept(id, slug, label, url) {
  return { id, slug, label, url, aliases: [], definition: label, reviewed_at: edition, practical_tip: "", source_urls: [], internal_links: [] };
}
const data = {
  meta: { updated_at: edition, version: "fixture-fr", caveats: ["Relation documentaire."] },
  root: { ...concept("geo", "generative-engine-optimization", "Generative Engine Optimization", ATLAS_URL), aliases: ["GEO"] },
  categories: [{ id: "structure", label: "Données structurées" }],
  nodes: [
    { ...concept("e1", "schema-org", "Schema.org", ATLAS_URL + "/schema-org"), category: "structure", aliases: ["Schéma"], evidence: {
      label: "Effet non démontré", level: "non_demontre", note: "Effet à démontrer.", source: { label: "Source", url: "https://schema.org/" }
    } },
    { ...concept("e2", "json-ld", "JSON-LD", ATLAS_URL + "/json-ld"), category: "structure" }
  ],
  edges: [
    { source: "geo", target: "e1", relation: "utilise", type: "famille", status: "editorial" },
    { source: "e1", target: "e2", relation: "peut être exprimé en", type: "usage", status: "editorial" }
  ]
};
async function rpc(method, params, extraHeaders = {}, url = endpoint) {
  const response = await worker.fetch(new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...extraHeaders },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
  }));
  const text = await response.text();
  const json = JSON.parse(text.startsWith("{") ? text : text.split(/\r?\n/).find(line => line.startsWith("data: ")).slice(6));
  return { response, json };
}
const call = (name, args) => rpc("tools/call", { name, arguments: args });

test("découverte et appels MCP avec un catalogue indisponible puis rétabli", async t => {
  const fetchCatalogue = t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url, CATALOGUE_URL);
    return new Response("Indisponible", { status: 503 });
  });
  const init = await rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(init.json.result.serverInfo.name, "atlas-geo-mcp");
  assert.equal(init.response.headers.get("mcp-session-id"), null);
  const listed = (await rpc("tools/list", {})).json.result.tools;
  assert.deepEqual(listed.map(t => t.name).sort(), ["get_geo_relations", "lookup_geo_concept", "search_geo_concepts"]);
  assert.ok(listed.every(t => t.annotations.readOnlyHint && !t.annotations.destructiveHint));
  const querySchema = listed.find(tool => tool.name === "search_geo_concepts").inputSchema.properties.query;
  // MCP clients validate the advertised schema outside JavaScript as well.
  assert.doesNotMatch(querySchema.pattern ?? "", /\\[pP]\{/);
  assert.equal(fetchCatalogue.mock.callCount(), 0);

  const unavailable = (await call("lookup_geo_concept", { slug: "geo" })).json.result;
  assert.ok(unavailable.isError);
  assert.equal(unavailable.structuredContent.code, "catalogue_unavailable");
  fetchCatalogue.mock.mockImplementation(async url => {
    assert.equal(url, CATALOGUE_URL);
    return Response.json(data);
  });

  const searched = (await call("search_geo_concepts", { query: "SCHEMA", category: "structure" })).json.result;
  assert.equal(searched.structuredContent.data.results[0].slug, "schema-org");
  assert.deepEqual(JSON.parse(searched.content[0].text), searched.structuredContent);
  const browse = (await call("search_geo_concepts", { limit: 1 })).json.result.structuredContent.data;
  assert.deepEqual([browse.total, browse.next_offset, browse.categories[0].id], [3, 1, "structure"]);
  const last = (await call("search_geo_concepts", { offset: 2, limit: 1 })).json.result.structuredContent.data;
  assert.deepEqual([last.next_offset, last.results[0].slug], [null, "json-ld"]);
  const empty = (await call("search_geo_concepts", { query: "inexistant" })).json.result;
  assert.equal(empty.isError, false);
  assert.equal(empty.structuredContent.data.total, 0);
  assert.equal((await call("search_geo_concepts", { query: "検索" })).json.result.isError, false);

  const fiche = (await call("lookup_geo_concept", { slug: "schema-org" })).json.result.structuredContent;
  assert.equal(fiche.data.evidence.level, "non_demontre");
  assert.deepEqual([fiche._attribution.author, fiche._attribution.canonical_url, fiche._attribution.updated_at, fiche._attribution.catalogue_version],
    ["Julien Gourdon", ATLAS_URL + "/schema-org", edition, "fixture-fr"]);
  const root = (await call("lookup_geo_concept", { slug: "geo" })).json.result.structuredContent;
  assert.equal(root._attribution.canonical_url, ATLAS_URL);
  const missing = (await call("lookup_geo_concept", { slug: "inconnu" })).json.result;
  assert.equal(missing.isError, true);
  assert.equal(missing.structuredContent.data.code, "concept_not_found");

  const incoming = (await call("get_geo_relations", { slug: "json-ld", direction: "in" })).json.result.structuredContent.data;
  const edge = incoming.results[0];
  assert.deepEqual([edge.source.slug, edge.relation, edge.target.slug, edge.status], ["schema-org", "peut être exprimé en", "json-ld", "editorial"]);
  assert.equal((await call("get_geo_relations", { slug: "json-ld", direction: "out" })).json.result.structuredContent.data.total, 0);
  for (const invalid of [{ limit: 100 }, { query: "  " }, { query: "---" }, { url: "https://example.com" }]) {
    const { json } = await call("search_geo_concepts", invalid);
    assert.ok(json.error || json.result?.isError);
  }
  assert.equal(fetchCatalogue.mock.callCount(), 2);
});

test("manifeste public et origine navigateur", async () => {
  const manifest = await worker.fetch(new Request("https://oracle.julien-gourdon.fr/.well-known/mcp.json"));
  const discovery = await manifest.json();
  assert.equal(discovery.endpoint, endpoint);
  assert.equal(discovery.repository.url, "https://github.com/JuJu78/julien-gourdon-oracle-mcp");
  const bridge = "https://julien-gourdon.fr/atlas-geo/api/mcp";
  const listed = await rpc("tools/list", {}, { Origin: "https://julien-gourdon.fr" }, bridge);
  assert.equal(listed.response.status, 200);
  assert.deepEqual(listed.json.result.tools.map(tool => tool.name).sort(), [...discovery.tools].sort());
  assert.equal((await worker.fetch(new Request("https://julien-gourdon.fr/atlas-geo/data.json"))).status, 403);
  const denied = await worker.fetch(new Request(endpoint, { method: "OPTIONS", headers: { Origin: "https://example.org" } }));
  assert.equal(denied.status, 403);
  const allowed = await worker.fetch(new Request(endpoint, { method: "OPTIONS", headers: { Origin: "https://julien-gourdon.fr" } }));
  assert.equal(allowed.headers.get("Access-Control-Allow-Origin"), "https://julien-gourdon.fr");
});
