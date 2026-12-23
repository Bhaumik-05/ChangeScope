import { type OrderItem, placeOrder } from './api.ts';
import { formatTotal } from './format.js';

export function Checkout({ items }: { items: OrderItem[] }) {
  return (
    <section className="checkout">
      <p>{formatTotal(items)}</p>
      <button type="button" onClick={() => placeOrder(items)}>
        Place order
      </button>
    </section>
  );
}
