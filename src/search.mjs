import { algoliasearch } from "algoliasearch";
import { catalog, localSearch, sectors } from "../public/catalog.mjs";
export function parseFilters(input) {
  const q = String(input.q ?? "").trim(),
    sector = String(input.sector ?? ""),
    location = String(input.location ?? ""),
    max = Number(input.max ?? 50000);
  if (
    q.length > 120 ||
    !["", ...sectors].includes(sector) ||
    !["", "New York", "Austin", "London", "Online"].includes(location) ||
    !Number.isSafeInteger(max) ||
    max < 0 ||
    max > 50000
  )
    throw new Error("Invalid filters");
  return {
    q,
    sector,
    location,
    max,
    available: input.available === "true" || input.available === true,
  };
}
export function createSearch({ client, indexName, stock } = {}) {
  return async (input) => {
    const f = parseFilters(input);
    if (!client) {
      const all = catalog.map((x) => ({
        ...x,
        capacity: stock ? stock(x.objectID) : x.capacity,
      }));
      return { source: "local", hits: localSearch(f, all) };
    }
    const facets = [
      f.sector && `sector:${f.sector}`,
      f.location && `location:${f.location}`,
    ].filter(Boolean);
    const response = await client.searchSingleIndex({
      indexName,
      searchParams: {
        query: f.q,
        facetFilters: facets,
        filters: `unitAmount <= ${f.max}`,
        hitsPerPage: 100,
        attributesToRetrieve: ["objectID"],
      },
    });
    const byId = new Map(catalog.map((x) => [x.objectID, x]));
    const hits = response.hits
      .map((h) => byId.get(h.objectID))
      .filter(Boolean)
      .map((x) => ({ ...x, capacity: stock ? stock(x.objectID) : x.capacity }));
    return {
      source: "algolia",
      hits: hits.filter(
        (x) =>
          (!f.sector || x.sector === f.sector) &&
          (!f.location || x.location === f.location) &&
          x.unitAmount <= f.max &&
          (!f.available || x.capacity > 0),
      ),
    };
  };
}
export function fromEnv(env = process.env) {
  const v = [env.ALGOLIA_APP_ID, env.ALGOLIA_SEARCH_KEY, env.ALGOLIA_INDEX];
  if (v.some(Boolean) && !v.every(Boolean))
    throw new Error("Incomplete Algolia configuration");
  if (!v.every(Boolean)) return {};
  const client = algoliasearch(v[0], v[1]);
  client.addAlgoliaAgent("agenticfinancehq_discovery_checkout_exchange_app", "1.0.0");
  return { client, indexName: v[2] };
}
