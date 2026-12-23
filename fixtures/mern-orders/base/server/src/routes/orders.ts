import { Router } from 'express';
import { createOrder } from '../controllers/orders.ts';

export const ordersRouter = Router();

ordersRouter.post('/', createOrder);
