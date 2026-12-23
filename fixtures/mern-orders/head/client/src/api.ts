export interface OrderItem {
  sku: string;
  quantity: number;
  price: number;
}

export async function placeOrder(items: OrderItem[]): Promise<void> {
  const response = await fetch('/api/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  });
  if (!response.ok) throw new Error('The order was not accepted.');
}
