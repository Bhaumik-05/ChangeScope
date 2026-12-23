import { createRoot } from 'react-dom/client';
import { Checkout } from './Checkout.tsx';

const items = [{ sku: 'tea', quantity: 2, price: 4 }];

createRoot(document.getElementById('root')).render(<Checkout items={items} />);
