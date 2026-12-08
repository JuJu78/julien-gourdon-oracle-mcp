import { z } from "zod";

export const ATLAS_URL = "https://julien-gourdon.fr/atlas-geo";
export const CATALOGUE_URL = ATLAS_URL + "/data.json";

const link = z.object({ label: z.string(), url: z.string() });
const node = z.object({
  id: z.string(),
  slug: z.string(),
  label: z.string(),
  url: z.string().regex(/^https:\/\/julien-gourdon\.fr\/atlas-geo(?:\/[a-z0-9-]+)?$/),
  aliases: z.array(z.string()),
  category: z.string().optional(),
  definition: z.string(),
  practical_tip: z.string(),
  reviewed_at: z.iso.date(),
  note: z.string().optional(),
  source_urls: z.array(link.extend({ type: z.string() })),
  internal_links: z.array(z.object({ title: z.string(), url: z.string() })),
  evidence: z.object({ level: z.string(), label: z.string(), note: z.string(), source: link }).optional(),
  wikidata: link.extend({ id: z.string() }).optional(),
  google_kg: z.object({
    mid: z.string(), status: z.string(), url: z.string(), checked_at: z.iso.date()
  }).optional()
});
const edge = z.object({
  source: z.string(), target: z.string(), type: z.string(), relation: z.string(),
  status: z.string(), property: z.string().optional(), evidence: z.string().optional()
});
const catalogue = z.object({
  meta: z.object({ updated_at: z.iso.date(), version: z.string(), caveats: z.array(z.string()) }),
  root: node,
  nodes: z.array(node).min(1),
  categories: z.array(z.object({ id: z.string(), label: z.string() })),
  edges: z.array(edge)
});

export function normalize(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

type Concept = z.infer<typeof node>;
function reference(concept: Concept) {
  return { slug: concept.slug, label: concept.label, canonical_url: concept.url };
}

export function indexCatalogue(raw: unknown) {
  const data = catalogue.parse(raw);
  const concepts = [data.root, ...data.nodes];
  const byId = new Map(concepts.map(concept => [concept.id, concept]));
  const bySlug = new Map(concepts.map(concept => [concept.slug, concept]));
  if (byId.size !== concepts.length || bySlug.size !== concepts.length) {
    throw new Error("Identifiants de fiches en double");
  }
  const relations = data.edges.map(({ source, target, ...relation }) => {
    const from = byId.get(source);
    const to = byId.get(target);
    if (!from || !to) throw new Error("Relation sans fiche");
    return { ...relation, source: reference(from), target: reference(to) };
  });
  const entries = concepts.map(concept => {
    const names = [concept.slug, concept.label, ...concept.aliases].map(normalize);
    const title = names.join(" ");
    return { concept, names, title, text: title + " " + normalize(concept.definition) };
  });
  return { meta: data.meta, categories: data.categories, byId, bySlug, entries, relations };
}

export type Atlas = ReturnType<typeof indexCatalogue>;

// Only the parsed public edition is shared between calls. No request or in-flight I/O is retained.
let cached: { atlas: Atlas; until: number } | undefined;
const MAX_CATALOGUE_BYTES = 2 * 1024 * 1024;
export async function loadAtlas(): Promise<Atlas> {
  if (cached && Date.now() < cached.until) return cached.atlas;
  const response = await fetch(CATALOGUE_URL, {
    headers: { Accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(8000)
  });
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json") || !response.body) {
    throw new Error(`Réponse du catalogue HTTP ${response.status} (${response.headers.get("content-type") ?? "sans type"})`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let json = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > MAX_CATALOGUE_BYTES) {
      await reader.cancel();
      throw new Error("Catalogue trop volumineux");
    }
    json += decoder.decode(value, { stream: true });
  }
  const atlas = indexCatalogue(JSON.parse(json + decoder.decode()));
  cached = { atlas, until: Date.now() + 300_000 };
  return atlas;
}

export function findConcept(atlas: Atlas, slug: string) {
  const key = slug.trim().toLowerCase();
  return atlas.bySlug.get(key) ?? atlas.byId.get(key);
}

function page<T>(items: T[], offset: number, limit: number) {
  const next = offset + limit;
  return { total: items.length, next_offset: next < items.length ? next : null, results: items.slice(offset, next) };
}

export function search(atlas: Atlas, query: string, category: string | undefined, offset: number, limit: number) {
  const term = normalize(query);
  const words = term.split(" ");
  const ranked = [];
  for (const entry of atlas.entries) {
    if (category && entry.concept.category !== category) continue;
    let score = 0;
    if (term) {
      if (entry.names.includes(term)) score = 4;
      else if (entry.names.some(name => name.includes(term))) score = 3;
      else if (words.every(word => entry.title.includes(word))) score = 2;
      else if (words.every(word => entry.text.includes(word))) score = 1;
      else continue;
    }
    ranked.push({ score, concept: entry.concept });
  }
  ranked.sort((a, b) => b.score - a.score);
  const result = page(ranked, offset, limit);
  return {
    ...result,
    results: result.results.map(({ concept }) => ({
      ...reference(concept), category: concept.category, definition: concept.definition, reviewed_at: concept.reviewed_at
    })),
    ...(!term && !category && offset === 0 ? { categories: atlas.categories } : {})
  };
}

export function related(atlas: Atlas, concept: Concept, direction: "in" | "out" | "both", offset: number, limit: number) {
  const relations = atlas.relations.filter(edge =>
    (direction !== "in" && edge.source.slug === concept.slug) ||
    (direction !== "out" && edge.target.slug === concept.slug)
  );
  // Show specific links before the generic membership edges connecting the entire atlas to GEO.
  const order = (edge: Atlas["relations"][number]) => edge.type !== "famille" ? 0 : edge.status === "wikidata_claim" ? 1 : 2;
  relations.sort((a, b) => order(a) - order(b));
  return { concept: reference(concept), ...page(relations, offset, limit), caveats: atlas.meta.caveats };
}
