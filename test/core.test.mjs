import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../src/orders.mjs";
import { createSearch, parseFilters, fromEnv } from "../src/search.mjs";
import { createStripe, sessionParams, createCheckout } from "../src/stripe.mjs";
import { createApp } from "../src/server.mjs";
import { catalog, localSearch } from "../public/catalog.mjs";
const event = (o, over = {}) => ({
  id: "evt_example",
  type: "checkout.session.completed",
  livemode: false,
  data: {
    object: {
      id: o.session,
      metadata: { order_id: o.id },
      client_reference_id: o.id,
      amount_total: o.amount,
      currency: "usd",
      payment_status: "paid",
      livemode: false,
    },
  },
  ...over,
});
test("fixed catalog unique and cross-sector", () => {
  assert.equal(new Set(catalog.map((x) => x.objectID)).size, 16);
  assert.equal(new Set(catalog.map((x) => x.sector)).size, 4);
});
test("local multi-term search and facets", () => {
  assert.equal(localSearch({ q: "camera film" }).length, 1);
  assert.equal(
    localSearch({ sector: "Education", location: "Online", max: 10000 }).length,
    1,
  );
  assert.equal(localSearch({ available: true }).length, 14);
});
test("query validation rejects injected facets and malformed price", () => {
  for (const x of [
    { sector: "x OR y" },
    { max: "1 OR 2" },
    { max: -1 },
    { q: "a".repeat(121) },
    { location: "evil" },
  ])
    assert.throws(() => parseFilters(x));
  assert.throws(() => fromEnv({ ALGOLIA_APP_ID: "one" }));
});
test("Algolia adapter builds v5 query and hydrates canonical IDs; stale results ignored", async () => {
  let call;
  const client = {
    searchSingleIndex: async (x) => (
      (call = x),
      {
        hits: [
          { objectID: "eq-camera", unitAmount: 1 },
          { objectID: "eq-audio" },
          { objectID: "missing" },
        ],
      }
    ),
  };
  const s = createSearch({
    client,
    indexName: "demo_catalog",
    stock: (id) => (id === "eq-audio" ? 0 : 4),
  });
  const result = await s({
    q: "camera",
    sector: "Equipment",
    location: "New York",
    max: 15000,
    available: true,
  });
  assert.equal(result.source, "algolia");
  assert.equal(result.hits.length, 1);
  assert.equal(result.hits[0].unitAmount, 12900);
  assert.equal(call.searchParams.filters, "unitAmount <= 15000");
  assert.deepEqual(call.searchParams.facetFilters, [
    "sector:Equipment",
    "location:New York",
  ]);
});
test("reserve rejects quantities, unknown products and overbooking", () => {
  const s = createStore();
  for (const qty of [0, 5, 1.5, "1"])
    assert.throws(() => s.reserve("eq-camera", qty));
  assert.throws(() => s.reserve("nope", 1));
  assert.throws(() => s.reserve("eq-audio", 1));
  const o = s.reserve("eq-camera", 4);
  assert.equal(o.amount, 51600);
  assert.equal(s.stock("eq-camera"), 0);
  assert.throws(() => s.reserve("eq-camera", 1));
  s.close();
});
test("signed event state logic is idempotent and never fulfills twice", () => {
  const s = createStore();
  const o = s.attach(s.reserve("eq-camera", 2).id, "cs_test_1");
  assert.equal(s.update(event(o)).status, "paid");
  assert.equal(s.update(event(o)).status, "duplicate");
  assert.equal(s.stock("eq-camera"), 2);
  s.close();
});
test("expiration restores stock, late paid event requires review", () => {
  const s = createStore();
  const o = s.attach(s.reserve("eq-camera", 2).id, "cs_test_1");
  assert.equal(
    s.update(event(o, { type: "checkout.session.expired" })).status,
    "released",
  );
  assert.equal(s.stock("eq-camera"), 4);
  assert.throws(() => s.update(event(o, { id: "evt_late" })), /after release/);
  s.close();
});
test("session mismatch, amount mismatch and live events rejected without changing state", () => {
  const s = createStore();
  const o = s.attach(s.reserve("eq-camera", 1).id, "cs_test_1");
  for (const mutate of [
    (e) => (e.data.object.id = "cs_test_bad"),
    (e) => (e.data.object.amount_total = 1),
    (e) => (e.livemode = true),
    (e) => (e.data.object.currency = "eur"),
  ]) {
    const e = event(o);
    mutate(e);
    assert.throws(() => s.update(e));
    assert.equal(s.get(o.id).state, "pending");
  }
  s.close();
});
test("unpaid session remains pending", () => {
  const s = createStore();
  const o = s.attach(s.reserve("ed-code", 1).id, "cs_test_1");
  const e = event(o);
  e.data.object.payment_status = "unpaid";
  assert.equal(s.update(e).status, "ignored");
  assert.equal(s.get(o.id).state, "pending");
  e.id = "evt_async";
  e.type = "checkout.session.async_payment_succeeded";
  e.data.object.payment_status = "paid";
  assert.equal(s.update(e).status, "paid");
  s.close();
});
test("payment adapter forbids live keys and sends server-derived price/idempotency", async () => {
  assert.throws(() => createStripe("sk_live_fake"));
  assert.equal(createStripe(""), null);
  const s = createStore();
  const o = s.reserve("eq-camera", 2);
  const p = sessionParams(o, "http://127.0.0.1:8080");
  assert.equal(p.line_items[0].price_data.unit_amount, 12900);
  assert.equal(p.line_items[0].quantity, 2);
  assert.equal(p.metadata.order_id, o.id);
  let args;
  await createCheckout({
    client: {
      checkout: {
        sessions: {
          create: async (...a) => ((args = a), { id: "cs_test_mock" }),
        },
      },
    },
    order: o,
    origin: "http://127.0.0.1:8080",
  });
  assert.equal(args[1].idempotencyKey, `discovery-${o.id}`);
  s.close();
});
test("HTTP checkout refuses forged origin and supplied price; Stripe webhook signature checked", async () => {
  const store = createStore();
  const stripe = createStripe("sk_test_fixture_not_a_real_key"),
    secret = "whsec_fixture_not_a_real_secret";
  const client = {
    checkout: {
      sessions: {
        create: async () => ({
          id: "cs_test_fake",
          url: "https://checkout.stripe.com/test-fixture",
        }),
      },
    },
    webhooks: stripe.webhooks,
  };
  const origin = "http://127.0.0.1:8989";
  const app = createApp({ store, client, webhookSecret: secret, origin });
  await new Promise((r) => app.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${app.address().port}`;
  try {
    const post = (data, headers = {}) =>
      fetch(base + "/api/checkout", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(data),
      });
    assert.equal((await post({ item: "eq-camera", qty: 1 })).status, 403);
    assert.equal(
      (await post({ item: "eq-camera", qty: 1, price: 1 }, { origin })).status,
      400,
    );
    const r = await post({ item: "eq-camera", qty: 2 }, { origin });
    assert.equal(r.status, 200);
    const result = await r.json();
    assert.equal(result.mode, "sandbox");
    const o = store.get(result.order);
    const payload = JSON.stringify(event(o));
    const webhook = (header) =>
      fetch(base + "/api/webhook", {
        method: "POST",
        headers: { "stripe-signature": header },
        body: payload,
      });
    assert.equal((await webhook("fake")).status, 400);
    const sig = stripe.webhooks.generateTestHeaderString({ payload, secret });
    assert.equal((await webhook(sig)).status, 200);
    assert.equal(store.get(o.id).state, "paid");
    const search = await fetch(base + "/api/search?sector=Equipment");
    assert.equal(
      (await search.json()).hits.find((x) => x.objectID === "eq-camera")
        .capacity,
      2,
    );
  } finally {
    await new Promise((r) => app.close(r));
    store.close();
  }
});
test("offline HTTP route does not create reservations", async () => {
  const store = createStore(),
    origin = "http://127.0.0.1:8080",
    app = createApp({ store, origin });
  await new Promise((r) => app.listen(0, "127.0.0.1", r));
  try {
    const base = `http://127.0.0.1:${app.address().port}`;
    assert.equal(
      (await (await fetch(base + "/api/mode")).json()).checkout,
      "simulation",
    );
    const r = await fetch(base + "/api/checkout", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ item: "eq-camera", qty: 1 }),
    });
    assert.equal((await r.json()).mode, "simulation");
    assert.equal(store.stock("eq-camera"), 4);
  } finally {
    await new Promise((r) => app.close(r));
    store.close();
  }
});
