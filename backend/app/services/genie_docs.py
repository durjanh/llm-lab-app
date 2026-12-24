"""The invented Northwind shop's policy documents: the unstructured half of the Genie space. They are a sample set of
the vector database (collection `shop-policies`), so Genie searches them with the same hybrid search as /vector-db.
The numbers match the shop's data: standard delivery is free over £50 and £3.99 below it, next day is £6.99."""
from __future__ import annotations

COLLECTION = "shop-policies"

RETURNS = """# Northwind returns and refunds policy

## Returning an item
You can return most items within 30 days of delivery for any reason. The item must be unused and in its original
packaging, with all accessories and manuals. Start a return from the Orders page of your account, which gives you a
returns code, then take the parcel and the code to any Post Office counter.

## Refunds
Refunds go back to the card or account you paid with. Once the warehouse has checked a returned item, we pay the
refund within 14 days. We refund the original delivery charge only when the whole order is returned. Bank transfers
can take a further three working days to show.

## Faulty goods
If an item develops a fault within 30 days, you can choose a full refund or a replacement. After 30 days and up to six
months, we first offer a repair or a replacement. We pay the cost of returning faulty goods.

## Items we cannot take back
For hygiene reasons we cannot take back socks or in-ear headphones once their packaging is opened, unless they are
faulty. Personalised items cannot be returned. Tents and sleeping bags that have been used outdoors can be returned
only if they are faulty.
"""

DELIVERY = """# Northwind delivery and warranty policy

## Delivery charges
Standard delivery is free on orders over £50 and costs £3.99 otherwise. It takes three to five working days.
Next-day delivery costs £6.99 for any order placed before 8pm, Monday to Friday.

## Dispatch
Orders are dispatched from our warehouse in Leeds. An order is marked dispatched when it leaves the warehouse and
delivered when the courier confirms delivery.

## Warranty
Electronics (headphones, speakers, smartwatches, chargers, keyboards and smart plugs) come with a two-year warranty.
Damage caused by drops, liquid or unauthorised repairs is not covered. Book a repair from the Orders page; a courier
collects the item within three working days.
"""

DOCUMENTS = {"Northwind returns and refunds policy": RETURNS, "Northwind delivery and warranty policy": DELIVERY}
