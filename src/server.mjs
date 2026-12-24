import http from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createStore } from "./orders.mjs";
import { createSearch, fromEnv } from "./search.mjs";
import { createStripe, createCheckout } from "./stripe.mjs";
const root = fileURLToPath(new URL("../public/", import.meta.url));
const files = {
  "/": "index.html",
  "/index.html": "index.html",
  "/app.mjs": "app.mjs",
  "/catalog.mjs": "catalog.mjs",
  "/style.css": "style.css",
};
const types = {
  html: "text/html; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
};
const send = (res, code, data) => {
  res.writeHead(code, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(data));
};
async function body(req) {
  let size = 0,
    parts = [];
  for await (const b of req) {
    size += b.length;
    if (size > 65536) throw Error("Request too large");
    parts.push(b);
  }
  return Buffer.concat(parts);
}
export function createApp({
  store = createStore(),
  search,
  client = null,
  webhookSecret = "",
  origin = "http://127.0.0.1:8080",
} = {}) {
  const find = search ?? createSearch({ stock: store.stock });
  return http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, origin);
      if (req.method === "GET" && files[u.pathname]) {
        const f = files[u.pathname];
        res.writeHead(200, {
          "Content-Type": types[f.split(".").pop()],
          "Content-Security-Policy":
            "default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(await readFile(root + f));
        return;
      }
      if (req.method === "GET" && u.pathname === "/api/search") {
        return send(res, 200, await find(Object.fromEntries(u.searchParams)));
      }
      if (req.method === "GET" && u.pathname === "/api/mode")
        return send(res, 200, { checkout: client ? "sandbox" : "simulation" });
      if (req.method === "POST" && u.pathname === "/api/checkout") {
        if (req.headers.origin !== origin)
          return send(res, 403, { error: "Invalid origin" });
        const data = JSON.parse(await body(req));
        if (Object.keys(data).some((k) => !["item", "qty"].includes(k)))
          return send(res, 400, { error: "Only item and quantity accepted" });
        if (!client) return send(res, 200, { mode: "simulation" });
        const order = store.reserve(data.item, data.qty);
        try {
          const session = await createCheckout({ client, order, origin });
          if (!session.url || !session.id) throw Error("Missing session");
          store.attach(order.id, session.id);
          return send(res, 200, {
            mode: "sandbox",
            url: session.url,
            order: order.id,
          });
        } catch (e) {
          console.error(
            "Session create uncertain; reservation retained for reconciliation",
            order.id,
          );
          return send(res, 502, {
            error:
              "Checkout unavailable. Reservation retained for operator review.",
          });
        }
      }
      if (req.method === "POST" && u.pathname === "/api/webhook") {
        if (!client || !webhookSecret)
          return send(res, 503, { error: "Webhook not configured" });
        const raw = await body(req);
        let event;
        try {
          event = client.webhooks.constructEvent(
            raw,
            req.headers["stripe-signature"],
            webhookSecret,
          );
        } catch {
          return send(res, 400, { error: "Invalid signature" });
        }
        try {
          return send(res, 200, store.update(event));
        } catch {
          return send(res, 409, { error: "Payment event requires review" });
        }
      }
      return send(res, 404, { error: "Not found" });
    } catch (e) {
      if (
        e.message === "Invalid filters" ||
        e.message === "Invalid item or quantity" ||
        e.message === "Insufficient availability" ||
        e instanceof SyntaxError
      )
        return send(res, 400, {
          error: e instanceof SyntaxError ? "Invalid JSON" : e.message,
        });
      console.error("Request failed");
      return send(res, 503, { error: "Request unavailable" });
    }
  });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8080),
    origin = process.env.APP_ORIGIN || `http://127.0.0.1:${port}`;
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("Invalid port");
  const client = createStripe(process.env.STRIPE_SECRET_KEY);
  if (client && !process.env.STRIPE_WEBHOOK_SECRET)
    throw Error("Sandbox checkout requires webhook secret");
  const store = createStore(process.env.ORDER_DB || "orders.sqlite");
  const search = createSearch({ ...fromEnv(), stock: store.stock });
  createApp({
    store,
    search,
    client,
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
    origin,
  }).listen(port, "127.0.0.1", () =>
    console.log(`Discovery checkout: ${origin}`),
  );
}
