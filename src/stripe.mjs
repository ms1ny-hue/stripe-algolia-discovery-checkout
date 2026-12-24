import Stripe from "stripe";
import { catalog } from "../public/catalog.mjs";
export function createStripe(secret) {
  if (!secret) return null;
  if (!/^(sk|rk)_test_/.test(secret))
    throw new Error("Only Stripe sandbox keys are accepted");
  return new Stripe(secret);
}
export function sessionParams(order, origin) {
  const item = catalog.find((x) => x.objectID === order.item);
  return {
    mode: "payment",
    payment_method_types: ["card"],
    line_items: [
      {
        quantity: order.qty,
        price_data: {
          currency: "usd",
          unit_amount: item.unitAmount,
          product_data: { name: item.title },
        },
      },
    ],
    client_reference_id: order.id,
    metadata: { order_id: order.id },
    success_url: `${origin}/?return=success&order=${order.id}`,
    cancel_url: `${origin}/?return=cancel&order=${order.id}`,
    expires_at: Math.floor(Date.now() / 1000) + 1800 + 60,
  };
}
export async function createCheckout({ client, order, origin }) {
  return client.checkout.sessions.create(sessionParams(order, origin), {
    idempotencyKey: `discovery-${order.id}`,
  });
}
