// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Basket, BasketItem, Product, ShopService } from '@/services/shopService';
import { BasketDrawer, ProductView } from './Storefront';

/* What has sold out says so before anybody tries to add it, on its own page and in the basket. */

afterEach(cleanup);

const boots: Product = {
  id: 'p1',
  title: 'Fell Boots',
  brand: 'Fernhill',
  category: 'Outdoor',
  price_pence: 1,
  stock: 0,
};

it.each([
  ['a sold-out product', boots, 'Out of stock', true],
  ['a sold-out product with sizes', { ...boots, attributes: { sizes: ['7', '8'] } }, 'Out of stock', true],
  [
    'one with sizes, until one is chosen',
    { ...boots, stock: 9, attributes: { sizes: ['7', '8'] } },
    'Choose a size',
    true,
  ],
  ['one with a single size', { ...boots, stock: 9, attributes: { sizes: ['7'] } }, 'Add to basket', false],
  ['one in stock', { ...boots, stock: 9 }, 'Add to basket', false],
])('labels the button on the page of %s', async (_, product, label, disabled) => {
  const service = { product: vi.fn().mockResolvedValue(product) } as unknown as ShopService;
  const nothing = () => {};
  render(
    <ProductView
      service={service}
      id="p1"
      onAdd={nothing}
      adding={null}
      onWish={nothing}
      onAsk={nothing}
      onBack={nothing}
    />,
  );
  expect(((await screen.findByRole('button', { name: label })) as HTMLButtonElement).disabled).toBe(disabled);
});

const line = (id: string, quantity: number, stock?: number, in_stock?: boolean): BasketItem => ({
  id,
  product_id: 'p1',
  title: `Boots ${id}`,
  quantity,
  unit_price_pence: 1,
  stock,
  in_stock,
});

it.each<[string, BasketItem[], (string | null)[], number[]]>([
  ['sold out', [line('a', 2, 0, false)], ['Out of stock'], [2]],
  ['fewer left than wanted', [line('a', 7, 6, false)], ['Only 6 left'], [7]],
  ['just enough', [line('a', 6, 6, true)], [null], [6]],
  ['plenty', [line('a', 1, 50, true)], [null], [20]],
  ['a basket that does not say', [line('a', 1)], [null], [20]],
  ['two sizes sharing what is left', [line('a', 1, 5, true), line('b', 2, 5, true)], [null, null], [3, 4]],
  [
    'two sizes wanting more than is left',
    [line('a', 2, 3, false), line('b', 2, 3, false)],
    ['Only 3 left', 'Only 3 left'],
    [2, 2],
  ],
])('the basket with %s says so, and offers no more than there are', (_, items, notes, most) => {
  const basket: Basket = { items, subtotal_pence: 1, total_pence: 1 };
  const nothing = () => {};
  render(
    <BasketDrawer
      open
      basket={basket}
      onClose={nothing}
      onQuantity={nothing}
      onRemove={nothing}
      onCheckout={nothing}
      busy={false}
      problem=""
    />,
  );
  const lines = items.map((i) => screen.getByLabelText(`Quantity of ${i.title}`));
  expect(lines.map((l) => l.closest('li')?.querySelector('.sh-stock')?.textContent ?? null)).toEqual(notes);
  expect(lines.map((l) => l.querySelectorAll('option').length)).toEqual(most);
});
