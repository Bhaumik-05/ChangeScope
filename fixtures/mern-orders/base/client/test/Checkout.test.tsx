import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { Checkout } from '../src/Checkout.tsx';

test('shows the total', () => {
  render(<Checkout items={[{ sku: 'tea', quantity: 2, price: 4 }]} />);

  expect(screen.getByText('Total: 8.00')).toBeDefined();
});
