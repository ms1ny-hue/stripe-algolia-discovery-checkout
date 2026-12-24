import { algoliasearch } from "algoliasearch";
import { catalog } from "../public/catalog.mjs";
const { ALGOLIA_APP_ID, ALGOLIA_INDEX_KEY, ALGOLIA_INDEX } = process.env;
if (
  process.env.CONFIRM_SYNTHETIC_INDEX !== "yes" ||
  !ALGOLIA_APP_ID ||
  !ALGOLIA_INDEX_KEY ||
  !ALGOLIA_INDEX ||
  !ALGOLIA_INDEX.startsWith("demo_")
)
  throw new Error(
    "Use a dedicated demo_ index, restricted indexing key and CONFIRM_SYNTHETIC_INDEX=yes",
  );
const client = algoliasearch(ALGOLIA_APP_ID, ALGOLIA_INDEX_KEY);
client.addAlgoliaAgent("agenticfinancehq_discovery_checkout_exchange_app", "1.0.0");
const { taskID } = await client.setSettings({
  indexName: ALGOLIA_INDEX,
  indexSettings: {
    searchableAttributes: [
      "title",
      "description",
      "tags",
      "sector",
      "location",
    ],
    attributesForFaceting: [
      "filterOnly(sector)",
      "filterOnly(location)",
      "filterOnly(unitAmount)",
    ],
  },
});
await client.waitForTask({ indexName: ALGOLIA_INDEX, taskID });
await client.saveObjects({
  indexName: ALGOLIA_INDEX,
  objects: catalog.map(
    ({ objectID, title, description, tags, sector, location, unitAmount }) => ({
      objectID,
      title,
      description,
      tags,
      sector,
      location,
      unitAmount,
    }),
  ),
  waitForTasks: true,
});
console.log(
  `Indexed ${catalog.length} synthetic records in dedicated demo index`,
);
