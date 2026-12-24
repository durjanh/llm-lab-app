import type { Question } from './chunking';

/* An invented returns policy, and questions with the one sentence that answers each, for comparing chunking. The
   questions use different words from the policy on purpose (present for gift, swap for exchange), as real ones do. */

export const POLICY = `# Northwind returns and repairs policy
## Returning an item
You can return most items within 30 days of delivery for any reason. The item must be unused and in its original packaging, with all accessories and manuals. Start a return from the Orders page of your account, which gives you a returns code. Take the parcel and the code to any Post Office counter. We email you when the parcel reaches our warehouse, usually within five working days.
## Refunds
Refunds go back to the card or account you paid with. Once the warehouse has checked a returned item, we pay the refund within 14 days. We refund the original delivery charge only when the whole order is returned. Bank transfers can take a further three working days to show in your account. If you paid with a gift card, the refund is added to a new gift card.
## Faulty goods
If an item develops a fault within 30 days, you can choose a full refund or a replacement. After 30 days and up to six months, we first offer a repair or a replacement. Report a fault with a photo or a short video of the problem. We pay the cost of returning faulty goods, including collection of large items. You do not need the original packaging to return a faulty item.
## Repairs under warranty
Electrical items come with a two-year manufacturer's warranty. Book a repair through the Repairs page, and a courier collects the item within three working days. Most repairs are finished within ten working days of the item reaching the repair centre. If the same fault returns after a repair, we replace the item at no cost. Damage caused by drops, liquid or unauthorised repairs is not covered.
## Exchanges
You can exchange an item for a different size or colour within 30 days. Exchanges are free when the new item costs the same. If the new item costs more, you pay the difference before we send it. If it costs less, we refund the difference to your original payment method. We send the new item as soon as the original reaches the warehouse.
## Gift returns
Someone who received an item as a gift can return it with the gift receipt. Gift returns are refunded as a gift card, never to the buyer's card. The person who bought the gift is not told about the return. Gift receipts are valid for 60 days from the date of purchase.
## Delivery and collection
Standard delivery is free on orders over £50 and costs £4.95 otherwise. Next-day delivery costs £7.95 when you order before 8pm. Large items such as sofas and fridges are delivered by a two-person team to the room of your choice. We can take away your old appliance for £25 when we deliver a new one.
## Items we cannot take back
For hygiene reasons we cannot take back earrings, underwear or opened cosmetics unless they are faulty. Personalised and engraved items cannot be returned. Software, games and films can be returned only if the seal is unbroken. Perishable goods such as flowers and food cannot be returned.`;

export const QUESTIONS: Question[] = [
  {
    q: 'How long does a refund take after I send something back?',
    answer: 'Once the warehouse has checked a returned item, we pay the refund within 14 days.',
  },
  { q: 'Where do I drop off a return?', answer: 'Take the parcel and the code to any Post Office counter.' },
  {
    q: 'My kettle broke after three months. What are my options?',
    answer: 'After 30 days and up to six months, we first offer a repair or a replacement.',
  },
  {
    q: 'Who pays the postage when I send back something that is broken?',
    answer: 'We pay the cost of returning faulty goods, including collection of large items.',
  },
  {
    q: 'How long do repairs usually take?',
    answer: 'Most repairs are finished within ten working days of the item reaching the repair centre.',
  },
  {
    q: 'Is dropping my phone covered by the warranty?',
    answer: 'Damage caused by drops, liquid or unauthorised repairs is not covered.',
  },
  {
    q: 'What happens if the jacket I swap to is cheaper?',
    answer: 'If it costs less, we refund the difference to your original payment method.',
  },
  {
    q: 'Will my friend find out I returned their present?',
    answer: 'The person who bought the gift is not told about the return.',
  },
  { q: 'How much is next-day delivery?', answer: 'Next-day delivery costs £7.95 when you order before 8pm.' },
  {
    q: 'Can you remove my old washing machine?',
    answer: 'We can take away your old appliance for £25 when we deliver a new one.',
  },
  {
    q: 'Can I send back earrings I did not like?',
    answer: 'For hygiene reasons we cannot take back earrings, underwear or opened cosmetics unless they are faulty.',
  },
  {
    q: 'Do I get the delivery charge back?',
    answer: 'We refund the original delivery charge only when the whole order is returned.',
  },
];
