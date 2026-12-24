import { catalog, localSearch, money } from "./catalog.mjs";
const $ = (s) => document.querySelector(s),
  form = $("#filters"),
  offers = $("#offers");
const forceOffline =
  new URLSearchParams(location.search).has("offline") ||
  location.protocol === "file:";
let source = "local",
  mode = "simulation",
  server = false,
  selected = null,
  hits = [],
  sequence = 0;
try {
  if (!forceOffline) {
    const r = await fetch("/api/mode");
    if (r.ok && r.headers.get("content-type")?.includes("json")) {
      mode = (await r.json()).checkout;
      server = true;
    }
  }
} catch {}
$("#mode").textContent =
  mode === "sandbox"
    ? "STRIPE SANDBOX · NO REAL PAYMENTS"
    : "OFFLINE DEMO · NO MONEY MOVES";
$("#checkout").textContent =
  mode === "sandbox" ? "Open Stripe sandbox checkout" : "Preview checkout";
function filters() {
  const f = Object.fromEntries(new FormData(form));
  return { ...f, available: !!f.available, max: Number(f.max) };
}
function make(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}
function select(item) {
  selected = item;
  $("#selected-title").textContent = item.title;
  $("#selected-desc").textContent =
    `${item.location} · ${money(item.unitAmount)} per place or item`;
  $("#quantity").disabled = false;
  $("#quantity").value = "1";
  for (const option of $("#quantity").options)
    option.disabled = Number(option.value) > item.capacity;
  $("#checkout").disabled = item.capacity < 1;
  $("#receipt").textContent = "";
  updateTotal();
  render();
}
function updateTotal() {
  const qty = Number($("#quantity").value);
  $("#total").textContent = money((selected?.unitAmount ?? 0) * qty);
}
function render() {
  offers.replaceChildren();
  if (!hits.length)
    offers.append(
      make("p", "empty", "No matching offers. Change your search or filters."),
    );
  for (const item of hits) {
    const card = make(
      "article",
      `offer${selected?.objectID === item.objectID ? " active" : ""}`,
    );
    card.dataset.sector = item.sector;
    card.append(
      make("div", "art", item.glyph),
      make("span", "meta", `${item.sector} · ${item.location}`),
      make("h3", "", item.title),
      make("p", "", item.description),
    );
    const foot = make("div", "offer-foot");
    foot.append(
      make("strong", "", money(item.unitAmount)),
      make("span", "", `${item.capacity} available`),
    );
    const button = make(
      "button",
      "",
      selected?.objectID === item.objectID ? "Selected" : "Choose offer",
    );
    button.disabled = item.capacity < 1;
    button.setAttribute("aria-label", `Choose ${item.title}`);
    button.addEventListener("click", () => select(item));
    card.append(foot, button);
    offers.append(card);
  }
}
async function refresh() {
  const seq = ++sequence,
    f = filters();
  let result;
  if (server) {
    try {
      const r = await fetch("/api/search?" + new URLSearchParams(f));
      if (!r.ok) throw Error();
      result = await r.json();
    } catch {
      if (seq !== sequence) return;
      offers.replaceChildren(
        make(
          "p",
          "empty",
          "Search unavailable. Retry or reset. No unverified availability is shown.",
        ),
      );
      $("#counts").textContent = "Search unavailable";
      selected = null;
      $("#checkout").disabled = true;
      $("#quantity").disabled = true;
      return;
    }
  } else result = { source: "local", hits: localSearch(f, catalog) };
  if (seq !== sequence) return;
  hits = result.hits;
  source = result.source;
  $("#counts").textContent =
    `${hits.length} offers · ${source === "algolia" ? "Algolia search" : "local fixture search"}`;
  if (selected) {
    const current = hits.find((x) => x.objectID === selected.objectID);
    if (current) {
      selected = current;
      for (const opt of $("#quantity").options)
        opt.disabled = Number(opt.value) > current.capacity;
      if (Number($("#quantity").value) > current.capacity)
        $("#quantity").value = "1";
      $("#checkout").disabled = !(current.capacity > 0);
      updateTotal();
    } else {
      selected = null;
      $("#selected-title").textContent = "Choose an offer";
      $("#selected-desc").textContent = "Your order summary will appear here.";
      $("#quantity").disabled = true;
      $("#checkout").disabled = true;
      $("#receipt").textContent = "";
      updateTotal();
    }
  }
  render();
}
let timer;
form.addEventListener("input", () => {
  clearTimeout(timer);
  timer = setTimeout(refresh, server ? 150 : 0);
});
form.addEventListener("reset", () => setTimeout(refresh, 0));
form.addEventListener("submit", (e) => {
  e.preventDefault();
  refresh();
});
$("#quantity").addEventListener("change", () => {
  updateTotal();
  $("#receipt").textContent = "";
});
$("#checkout").addEventListener("click", async () => {
  if (!selected) return;
  const qty = Number($("#quantity").value);
  if (qty < 1 || qty > selected.capacity) return;
  const receipt = $("#receipt");
  if (mode === "simulation") {
    receipt.textContent = `Simulation only: ${qty} × ${selected.title}, ${money(selected.unitAmount * qty)}. A real backend would verify price and inventory before creating a sandbox Checkout Session.`;
    return;
  }
  $("#checkout").disabled = true;
  try {
    const r = await fetch("/api/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ item: selected.objectID, qty }),
      }),
      data = await r.json();
    if (!r.ok || data.mode !== "sandbox" || !data.url)
      throw Error(data.error || "Checkout unavailable");
    location.assign(data.url);
  } catch (e) {
    receipt.textContent = e.message;
    $("#checkout").disabled = false;
  }
});
const returned = new URLSearchParams(location.search).get("return");
if (returned)
  $("#receipt").textContent =
    returned === "success"
      ? "Returned from sandbox checkout. Payment state must be confirmed by the signed event."
      : "Checkout canceled. The reservation is released by the verified expiration event.";
refresh();
