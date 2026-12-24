import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { catalog } from "../public/catalog.mjs";
export function createStore(path = ":memory:") {
  const db = new DatabaseSync(path);
  db.exec(
    `PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY, item TEXT NOT NULL, qty INTEGER NOT NULL, amount INTEGER NOT NULL, state TEXT NOT NULL, session TEXT UNIQUE, created INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY);`,
  );
  const item = (id) => catalog.find((x) => x.objectID === id);
  const stock = (id) => {
    const x = item(id);
    if (!x) return 0;
    const used = db
      .prepare(
        "SELECT COALESCE(SUM(qty),0) AS used FROM orders WHERE item=? AND state IN ('pending','paid')",
      )
      .get(id).used;
    return x.capacity - used;
  };
  function tx(fn) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const x = fn();
      db.exec("COMMIT");
      return x;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  const get = (id) => db.prepare("SELECT * FROM orders WHERE id=?").get(id);
  function reserve(id, qty) {
    if (!Number.isInteger(qty) || qty < 1 || qty > 4 || !item(id))
      throw new Error("Invalid item or quantity");
    return tx(() => {
      if (stock(id) < qty) throw new Error("Insufficient availability");
      const o = {
        id: randomUUID(),
        item: id,
        qty,
        amount: item(id).unitAmount * qty,
        state: "pending",
        created: Date.now(),
      };
      db.prepare(
        "INSERT INTO orders(id,item,qty,amount,state,created) VALUES(?,?,?,?,?,?)",
      ).run(o.id, id, qty, o.amount, o.state, o.created);
      return o;
    });
  }
  function attach(id, session) {
    db.prepare(
      "UPDATE orders SET session=? WHERE id=? AND state='pending' AND session IS NULL",
    ).run(session, id);
    return get(id);
  }
  function update(event) {
    return tx(() => {
      if (db.prepare("SELECT id FROM events WHERE id=?").get(event.id))
        return { status: "duplicate" };
      if (
        ![
          "checkout.session.completed",
          "checkout.session.async_payment_succeeded",
          "checkout.session.expired",
          "checkout.session.async_payment_failed",
        ].includes(event.type)
      )
        return { status: "ignored" };
      const s = event.data.object;
      const id = s.metadata?.order_id;
      const o = id && get(id);
      if (!o) return { status: "unmatched" };
      if (s.id !== o.session || s.client_reference_id !== id)
        throw new Error("Session mismatch or not yet attached");
      if (s.livemode === true || event.livemode === true)
        throw new Error("Live event not allowed");
      const paid =
        [
          "checkout.session.completed",
          "checkout.session.async_payment_succeeded",
        ].includes(event.type) && s.payment_status === "paid";
      const expired =
        event.type === "checkout.session.expired" ||
        event.type === "checkout.session.async_payment_failed";
      if (!paid && !expired) return { status: "ignored" };
      if (paid && (s.amount_total !== o.amount || s.currency !== "usd"))
        throw new Error("Payment mismatch");
      if (paid && o.state === "released")
        throw new Error("Payment received after release");
      if (o.state === "pending") {
        db.prepare("UPDATE orders SET state=? WHERE id=?").run(
          paid ? "paid" : "released",
          id,
        );
      }
      db.prepare("INSERT INTO events VALUES(?)").run(event.id);
      return { status: get(id).state };
    });
  }
  return { stock, reserve, attach, get, update, db, close: () => db.close() };
}
