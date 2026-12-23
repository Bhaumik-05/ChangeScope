// A decoy: the same name as the client function, in a package that nothing imports.
export function placeOrder(queue: string[], sku: string): number {
  return queue.push(sku);
}
