// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shopService, type Product, type Session, type ShopEvent, type ShopInfo } from '@/services/shopService';
import { Router } from '@/testing/router';
import ShopAssistantPage from './ShopAssistantPage';

/* Signing in part-way through a chat. Found by a user: a guest chatting with Wren pressed Add, was asked to sign in,
   and lost the conversation. */

const boots: Product = {
  id: 'p1',
  title: 'Fell Boots',
  brand: 'Fernhill',
  category: 'Outdoor',
  description: 'Boots.',
  price_pence: 4999,
  stock: 3,
};
const KATE = { id: 'c1', display_name: 'Kate Davies' };
const session = (chat: string | null): Session => ({ token: 't', customer: KATE, chat_session_id: chat });

const sized = (...sizes: string[]): Product => ({ ...boots, attributes: { sizes } });

/** The product Wren's reply shows. */
let found: Product;
let end: () => void;
let signal: AbortSignal | undefined;

beforeEach(() => {
  found = boots;
  window.scrollTo = vi.fn();
  vi.spyOn(shopService, 'search').mockResolvedValue({ items: [] } as never);
  vi.spyOn(shopService, 'recommendations').mockResolvedValue({ items: [] } as never);
  vi.spyOn(shopService, 'basket').mockResolvedValue(null as never);
  vi.spyOn(shopService, 'addToBasket').mockResolvedValue({ items: [] } as never);
  vi.spyOn(shopService, 'info').mockResolvedValue({
    db: { available: true },
    data: { products: 5 },
    models: [{ id: 'm', name: 'Model', provider: 'anthropic', efforts: ['low'] }],
    default_model: 'm',
  } as unknown as ShopInfo);
  vi.spyOn(shopService, 'customers').mockResolvedValue([KATE]);
  // The reply shows a product and stays open until the test ends it, or the page stops it.
  vi.spyOn(shopService, 'chat').mockImplementation((_body, onEvent: (e: ShopEvent) => void, s?: AbortSignal) => {
    signal = s;
    onEvent({ type: 'session', session_id: 'chat-1' } as ShopEvent);
    onEvent({ type: 'text', agent: 'main', delta: 'Try these boots.' } as ShopEvent);
    onEvent({ type: 'products', items: [found] } as unknown as ShopEvent);
    return new Promise<void>((resolve) => {
      end = () => {
        onEvent({ type: 'done', text: 'Try these boots.', cost_usd: 0 } as ShopEvent);
        resolve();
      };
    });
  });
});

afterEach(() => {
  cleanup();
  shopService.signOut();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

function send(text: string) {
  const box = screen.getByPlaceholderText(/Ask about a product/);
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: 'Enter' });
}

/** Signs in from the box, as a demo shopper or with a new account. */
async function pickKate() {
  fireEvent.click(await screen.findByRole('button', { name: /Kate Davies/ }));
}
async function createKate() {
  fireEvent.click(await screen.findByRole('tab', { name: 'Create account' }));
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Kate' } });
  fireEvent.change(screen.getByLabelText('A made-up email'), { target: { value: 'kate@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
}

/** A guest asks for boots, then presses Add on the product Wren shows, which opens the sign-in box. */
async function chatThenAdd(finished = true) {
  render(<ShopAssistantPage />, { wrapper: Router });
  await waitFor(() => expect(shopService.info).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: /Chat with Wren/ }));
  send('I need walking boots');
  await screen.findByText('Try these boots.');
  if (finished) {
    end();
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Stop/ })).toBeNull());
  }
  fireEvent.click(screen.getByRole('button', { name: /^Add/ }));
}

describe('signing in part-way through a chat', () => {
  it('keeps the conversation, and the next message goes on with it', async () => {
    const signIn = vi.spyOn(shopService, 'signIn').mockResolvedValue(session('chat-1'));
    await chatThenAdd();
    await pickKate();
    await screen.findByText(/^Signed in as Kate Davies\./);
    expect(signIn).toHaveBeenCalledWith('c1', [], 'chat-1');
    expect(screen.getByText('I need walking boots')).toBeTruthy();
    expect(screen.getByText('Try these boots.')).toBeTruthy();
    send('Add the first one');
    await waitFor(() => expect(shopService.chat).toHaveBeenCalledTimes(2));
    expect(vi.mocked(shopService.chat).mock.calls[1][0].session_id).toBe('chat-1');
  });

  it('does the same for a new account, stopping a reply that is still being written', async () => {
    const create = vi.spyOn(shopService, 'createAccount').mockResolvedValue(session('chat-1'));
    await chatThenAdd(false);
    await createKate();
    await screen.findByText(/^Signed in as Kate Davies\./);
    expect(create).toHaveBeenCalledWith('Kate', 'kate@example.test', [], 'chat-1');
    expect(signal?.aborted).toBe(true);
    expect(screen.getByText('Try these boots.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Stop/ })).toBeNull(); // the chat is ready for the next message
  });

  it('clears a chat the server says is not this shopper’s', async () => {
    vi.spyOn(shopService, 'signIn').mockResolvedValue(session(null));
    await chatThenAdd();
    await pickKate();
    await screen.findByText(/^Signed in as Kate Davies\./);
    expect(screen.queryByText('I need walking boots')).toBeNull();
  });

  it('leaves the chat as it was when signing in fails', async () => {
    vi.spyOn(shopService, 'signIn').mockRejectedValue(new Error('The shop is closed.'));
    await chatThenAdd(false);
    await pickKate();
    await screen.findByText(/The shop is closed/);
    expect(screen.getByText('Try these boots.')).toBeTruthy();
    send('And socks');
    await waitFor(() => expect(shopService.chat).toHaveBeenCalledTimes(2));
    expect(vi.mocked(shopService.chat).mock.calls[1][0].session_id).toBe('chat-1');
  });
});

describe('the item a guest pressed Add on', () => {
  it('goes into the basket once they have signed in, before the page loads that basket', async () => {
    vi.spyOn(shopService, 'signIn').mockResolvedValue(session('chat-1'));
    await chatThenAdd();
    await screen.findByText('Sign in or create an account to add Fell Boots to your basket.');
    expect(shopService.addToBasket).not.toHaveBeenCalled();
    vi.mocked(shopService.basket).mockClear();
    shopService.session = session('chat-1'); // as signing in leaves it, so the page asks for the basket
    await pickKate();
    await screen.findByText('Signed in as Kate Davies. Added Fell Boots to your basket.');
    expect(vi.mocked(shopService.addToBasket).mock.calls).toEqual([['p1', 1, undefined]]);
    await waitFor(() => expect(shopService.basket).toHaveBeenCalled());
    // A basket asked for first could arrive last, and take the item off the screen again.
    expect(vi.mocked(shopService.basket).mock.invocationCallOrder[0]).toBeGreaterThan(
      vi.mocked(shopService.addToBasket).mock.invocationCallOrder[0],
    );
  });

  it('goes straight in, with no box, when they are signed in already', async () => {
    vi.spyOn(shopService, 'signIn').mockResolvedValue(session('chat-1'));
    await chatThenAdd();
    await pickKate();
    await screen.findByText(/^Signed in as Kate Davies\./);
    fireEvent.click(screen.getByRole('button', { name: /^Add/ }));
    await screen.findByText('Added Fell Boots to your basket.');
    expect(shopService.addToBasket).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('dialog', { name: 'Sign in' })).toBeNull();
  });

  it('goes into a new account’s basket too, after changing to that tab', async () => {
    vi.spyOn(shopService, 'createAccount').mockResolvedValue(session('chat-1'));
    await chatThenAdd();
    await createKate();
    await screen.findByText(/Added Fell Boots to your basket\./);
    expect(shopService.addToBasket).toHaveBeenCalledTimes(1);
  });

  it('says why when it cannot be added, and signs them in all the same', async () => {
    vi.spyOn(shopService, 'signIn').mockResolvedValue(session('chat-1'));
    vi.mocked(shopService.addToBasket).mockRejectedValue(new Error('It has sold out.'));
    await chatThenAdd();
    await pickKate();
    await screen.findByText('Signed in as Kate Davies. Fell Boots was not added to your basket: It has sold out.');
    expect(screen.queryByRole('dialog', { name: 'Sign in' })).toBeNull();
    expect(screen.getByText('I need walking boots')).toBeTruthy();
  });

  it('is forgotten when they close the box, so signing in later adds nothing', async () => {
    vi.spyOn(shopService, 'signIn').mockResolvedValue(session('chat-1'));
    await chatThenAdd();
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: /^Basket/ }));
    await screen.findByText('Sign in or create an account to use a basket.');
    await pickKate();
    await screen.findByText('Signed in as Kate Davies.');
    expect(shopService.addToBasket).not.toHaveBeenCalled();
  });
});

describe('an item that comes in sizes', () => {
  it('asks for the size, then adds that one', async () => {
    found = sized('7', '8', '9');
    shopService.session = session(null);
    await chatThenAdd();
    const box = screen.getByRole('dialog', { name: 'Choose a size' });
    expect(within(box).getByText('Fell Boots')).toBeTruthy();
    expect(shopService.addToBasket).not.toHaveBeenCalled();
    fireEvent.click(within(box).getByRole('button', { name: '8' }));
    await screen.findByText('Added Fell Boots (size 8) to your basket.');
    expect(vi.mocked(shopService.addToBasket).mock.calls).toEqual([['p1', 1, '8']]);
    expect(screen.queryByRole('dialog', { name: 'Choose a size' })).toBeNull();
  });

  it('asks a guest for the size first, and remembers it while they sign in', async () => {
    vi.spyOn(shopService, 'signIn').mockResolvedValue(session('chat-1'));
    found = sized('7', '8', '9');
    await chatThenAdd();
    fireEvent.click(screen.getByRole('button', { name: '9' }));
    await pickKate();
    await screen.findByText('Signed in as Kate Davies. Added Fell Boots (size 9) to your basket.');
    expect(vi.mocked(shopService.addToBasket).mock.calls).toEqual([['p1', 1, '9']]);
  });

  it.each([
    ['Cancel', () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
    ['a press outside the box', () => fireEvent.click(screen.getByRole('dialog', { name: 'Choose a size' }))],
  ])('adds nothing on %s, and leaves the chat open', async (_, leave) => {
    found = sized('7', '8');
    await chatThenAdd();
    const box = screen.getByRole('dialog', { name: 'Choose a size' });
    fireEvent.click(within(box).getByText('Fell Boots')); // a press inside it is not a press outside
    fireEvent.keyDown(box, { key: 'Escape' }); // the browser closes the box; the chat behind must not see the key
    expect(screen.getByRole('button', { name: /Chat with Wren/ }).className).toContain('hidden');
    leave();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Choose a size' })).toBeNull());
    expect(screen.queryByRole('dialog', { name: 'Sign in' })).toBeNull();
    expect(shopService.addToBasket).not.toHaveBeenCalled();
  });

  it('does not ask when there is only one, which the server fills in', async () => {
    found = sized('One size');
    shopService.session = session(null);
    await chatThenAdd();
    await screen.findByText('Added Fell Boots to your basket.');
    expect(vi.mocked(shopService.addToBasket).mock.calls).toEqual([['p1', 1, undefined]]);
  });
});

it('shows the sign-in box over the chat, which fills the screen on a phone', () => {
  const css = readFileSync('src/pages/shop-assistant/shop.css', 'utf8');
  const layers = (name: string) =>
    [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, rule]) => rule.split(',').some((r) => r.trim().endsWith(name)))
      .flatMap(([, , body]) => [...body.matchAll(/z-index: (\d+)/g)].map((m) => Number(m[1])));
  expect(layers('.sh-chat')).toHaveLength(2); // beside the shop, and filling a phone
  expect(layers('.sh-modal-scrim').at(-1)).toBeGreaterThan(Math.max(...layers('.sh-chat')));
});

describe('a picture in the chat', () => {
  const photo = new File(['x'], 'boots.png', { type: 'image/png' });

  /** Opens the chat as a guest and attaches the picture. */
  async function attach() {
    vi.spyOn(shopService, 'upload').mockResolvedValue([{ id: 'u1', name: 'boots.png', size: 1 }] as never);
    render(<ShopAssistantPage />, { wrapper: Router });
    await waitFor(() => expect(shopService.info).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: /Chat with Wren/ }));
    await attachAnother();
  }
  async function attachAnother() {
    const clipboardData = { files: [photo], getData: () => '' };
    fireEvent.paste(screen.getByPlaceholderText(/Ask about a product/), { clipboardData });
    await screen.findByRole('button', { name: 'Remove boots.png' });
  }

  it('can be sent by a guest, with a note that a local model may not read it', async () => {
    const shop = (images: boolean | null) =>
      ({
        db: { available: true },
        data: { products: 5 },
        models: [{ id: 'm', name: 'Model', provider: 'local', efforts: [], images }],
        default_model: 'm',
      }) as unknown as ShopInfo;
    const info = vi.mocked(shopService.info).mockResolvedValue(shop(null));
    await attach();
    expect(screen.queryByText('Sign in to attach pictures.')).toBeNull();
    expect(screen.getByText('This model may not read pictures.')).toBeTruthy();
    send('Something like this');
    await waitFor(() => expect(shopService.chat).toHaveBeenCalled());
    expect(vi.mocked(shopService.chat).mock.calls[0][0].attachments).toEqual(['u1']);
    // It moves from the message box to the message, where it can still be opened.
    expect(screen.queryByRole('button', { name: 'Remove boots.png' })).toBeNull();
    const sent = screen.getByRole('list', { name: 'Pictures sent' });
    fireEvent.click(within(sent).getByRole('button', { name: 'Look at boots.png' }));
    expect(screen.getByRole('dialog', { name: 'boots.png' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close the picture' }));
    // The reply shows whether the model reads pictures, so the page asks again and the note goes.
    info.mockClear().mockResolvedValueOnce(shop(true));
    end();
    await waitFor(() => expect(info).toHaveBeenCalledTimes(1));
    await attachAnother();
    expect(screen.queryByText('This model may not read pictures.')).toBeNull();
    // Not being able to ask says nothing about the chat, which worked.
    info.mockRejectedValueOnce(new Error('Timed out'));
    send('And this');
    await waitFor(() => expect(shopService.chat).toHaveBeenCalledTimes(2));
    end();
    await waitFor(() => expect(info).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/cannot be reached/)).toBeNull();
  });

  it.each([
    ['signing out', 'Sign out', /^Signed out/],
    ['changing to another shopper', 'Switch demo shopper', /^Signed in as Kate Davies/],
  ])('comes along when a guest signs in, and is taken off on %s', async (_, item, said) => {
    vi.spyOn(shopService, 'signIn').mockResolvedValue(session(null));
    await attach();
    fireEvent.click(screen.getByRole('button', { name: /^Basket/ }));
    await pickKate();
    await screen.findByText('Signed in as Kate Davies.');
    expect(screen.getByText('boots.png')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Kate' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: item }));
    if (item !== 'Sign out') await pickKate();
    await waitFor(() => expect(screen.queryByText('boots.png')).toBeNull());
    expect(await screen.findByText(said)).toBeTruthy();
  });
});
