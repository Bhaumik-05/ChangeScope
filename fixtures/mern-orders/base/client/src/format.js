export function formatTotal(items) {
  const total = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  return `Total: ${total.toFixed(2)}`;
}
