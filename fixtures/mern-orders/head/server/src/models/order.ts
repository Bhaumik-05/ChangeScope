import { model, Schema } from 'mongoose';

export const OrderSchema = new Schema({
  items: [
    {
      sku: { type: String, required: true },
      quantity: { type: Number, required: true },
      price: { type: Number, required: true },
    },
  ],
  shippingAddress: { type: String, required: true },
});

export const Order = model('Order', OrderSchema);
