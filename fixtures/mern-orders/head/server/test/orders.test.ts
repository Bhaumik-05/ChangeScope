import request from 'supertest';
import { expect, test } from 'vitest';
import { app } from '../src/app.ts';

test('POST /api/orders creates an order', async () => {
  const response = await request(app)
    .post('/api/orders')
    .send({ items: [{ sku: 'tea', quantity: 2, price: 4 }] });

  expect(response.status).toBe(201);
});
