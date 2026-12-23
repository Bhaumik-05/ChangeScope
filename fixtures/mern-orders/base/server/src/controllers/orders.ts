import type { Request, Response } from 'express';
import { Order } from '../models/order.ts';

export async function createOrder(req: Request, res: Response) {
  const order = await Order.create({ items: req.body.items });
  res.status(201).json({ id: order.id });
}
