"""Genie's spaces: each is a set of curated, read-only views over one data source, the joins between them, and what a
space starts with (instructions, sample questions, trusted queries, benchmarks and a dashboard).

`shop` is the lab's invented online shop (./tools/shop-data.sh), with its policy documents. `northwind` is Microsoft's
classic Northwind Traders sample (./tools/northwind.sh), optionally scaled up with invented orders for load tests.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable

from .genie_docs import COLLECTION


@dataclass(frozen=True)
class SpaceDef:
    key: str
    schema: str  # where the views go
    source: str  # the schema they read
    views: tuple[str, ...]
    # How the views join. The model is given these with the tables, so it never lists a table without a join condition
    # (a cross join that multiplies every figure is the classic wrong answer that still looks plausible).
    joins: tuple[tuple[str, str], ...]
    body: Callable[[str, str], str]  # (views schema, source schema) -> CREATE VIEW and COMMENT statements
    check_table: str  # a source table that must exist first
    script: str  # what loads the source data
    folder: str  # under generated/genie/; "" is the folder itself
    note: str  # one line for the model: what the data is and when it runs
    space: dict[str, Any]
    dashboard: dict[str, Any]
    documents: str | None = None  # the vector database collection the space may search
    document_set: str = ""  # the sample set (vectordb.samples) that fills it
    # Row-level security: a source table, and which of its rows a person may see. {mine} is their key values in this
    # space (genie_people.py) as an array, and {s} the source schema. A subquery obeys the policies of the table it
    # reads, so an order line follows its order.
    policies: tuple[tuple[str, str], ...] = ()


# ----- the shop -----
def _shop_views(g: str, s: str) -> str:
    return f"""CREATE VIEW {g}.products AS
  SELECT id AS product_id, title, brand, category, subcategory, round(price_pence / 100.0, 2) AS price_gbp, stock,
         rating, review_count, attributes->>'colour' AS colour, attributes->>'material' AS material
  FROM {s}.products;
CREATE VIEW {g}.customers AS
  SELECT customer_id, display_name AS name, preferences->>'budget' AS budget,
         preferences->'likes'->>0 AS favourite_category
  FROM {s}.customers;
CREATE VIEW {g}.orders AS
  SELECT id AS order_id, customer_id, placed_at, status, delivery, offer_code,
         round(subtotal_pence / 100.0, 2) AS subtotal_gbp, round(discount_pence / 100.0, 2) AS discount_gbp,
         round(delivery_pence / 100.0, 2) AS delivery_gbp, round(total_pence / 100.0, 2) AS total_gbp
  FROM {s}.orders;
CREATE VIEW {g}.order_items AS
  SELECT id AS item_id, order_id, customer_id, product_id, quantity, size,
         round(price_pence / 100.0, 2) AS unit_price_gbp, round(price_pence * quantity / 100.0, 2) AS line_total_gbp
  FROM {s}.order_items;
CREATE VIEW {g}.returns AS
  SELECT id AS return_id, customer_id, order_item_id AS item_id, reason, status, created_at
  FROM {s}.returns;
COMMENT ON VIEW {g}.products IS 'Every product the shop sells, with its current price and stock.';
COMMENT ON COLUMN {g}.products.category IS 'One of Clothing, Electronics, Home, Outdoor.';
COMMENT ON COLUMN {g}.products.price_gbp IS 'Current list price in pounds. Order lines keep the price paid.';
COMMENT ON COLUMN {g}.products.stock IS 'Units in stock now.';
COMMENT ON COLUMN {g}.products.rating IS 'Average review rating, 1 to 5.';
COMMENT ON VIEW {g}.customers IS 'Shoppers with an account. Names are invented.';
COMMENT ON COLUMN {g}.customers.budget IS 'The shopper''s stated budget: value, mid or premium.';
COMMENT ON COLUMN {g}.customers.favourite_category IS 'The category the shopper said they like most.';
COMMENT ON VIEW {g}.orders IS 'One row per order. Money in pounds.';
COMMENT ON COLUMN {g}.orders.placed_at IS 'When the order was placed (UTC).';
COMMENT ON COLUMN {g}.orders.status IS 'placed (not yet paid), dispatched or delivered.';
COMMENT ON COLUMN {g}.orders.delivery IS 'standard or next_day.';
COMMENT ON COLUMN {g}.orders.total_gbp IS 'What the shopper paid: subtotal minus discount plus delivery.';
COMMENT ON VIEW {g}.order_items IS 'One row per product line in an order. Join to orders on order_id, to products on product_id.';
COMMENT ON COLUMN {g}.order_items.unit_price_gbp IS 'The price paid for one unit.';
COMMENT ON COLUMN {g}.order_items.line_total_gbp IS 'unit_price_gbp times quantity.';
COMMENT ON VIEW {g}.returns IS 'Returns requested for order lines. Join to order_items on item_id.';"""


SALES = "status IN ('dispatched', 'delivered')"
_BRAND_SALES = (f"SELECT p.brand, round(sum(i.line_total_gbp), 2) AS sales_gbp FROM order_items i "
                f"JOIN orders o USING (order_id) JOIN products p USING (product_id) WHERE o.{SALES} "
                "GROUP BY 1 ORDER BY 2 DESC")

SHOP = SpaceDef(
    key="shop", schema="genie", source="shop",
    views=("products", "customers", "orders", "order_items", "returns"),
    joins=(("order_items.order_id", "orders.order_id"), ("order_items.product_id", "products.product_id"),
           ("orders.customer_id", "customers.customer_id"), ("returns.item_id", "order_items.item_id")),
    body=_shop_views, check_table="orders",
    script="./tools/shop-data.sh", folder="", documents=COLLECTION, document_set="shop",
    policies=(("customers", "preferences->>'budget' = ANY ({mine})"),
              *((t, "customer_id IN (SELECT customer_id FROM {s}.customers)") for t in ("orders", "order_items", "returns"))),
    note="The shop, its customers and its products are invented; its orders run through 2026.",
    space={
        "title": "Northwind shop: sales and customers",
        "description": "Orders, products and customers of the lab's invented online shop, with its returns, delivery "
                       "and warranty policy.",
        "instructions": [
            {"id": "i-sales", "source": "author",
             "text": "Sales and revenue mean the sum of orders.total_gbp over orders whose status is dispatched or "
                     "delivered. An order that is only placed has not been paid for yet."},
            {"id": "i-fy", "source": "author",
             "text": "The financial year runs from 1 April to 31 March and is named by the year it ends: FY27 is "
                     "1 April 2026 to 31 March 2027."},
            {"id": "i-active", "source": "author",
             "text": "An active customer has placed at least one order in the last 90 days."},
            {"id": "i-low", "source": "author",
             "text": "Low stock means fewer than 20 units; a stock-out means 0 units."},
            {"id": "i-docs", "source": "author",
             "text": "For a question about a rule (returns, refunds, delivery charges, warranty), search the policy "
                     "documents and say what they say, with the document's name."},
        ],
        "samples": [
            "What were total sales by month this year?",
            "Which five brands sold the most in FY27 so far?",
            "Who are our ten most valuable customers, and which budget segment are they in?",
            "Which products are out of stock but sold well in the last 90 days?",
            "How does next-day delivery compare with standard on orders and average order value?",
            "What is our return rate by category, and what does the policy say about refunds?",
            "Make an Excel workbook of sales by month and by category, with a chart on each sheet.",
        ],
        "trusted": [
            {"id": "t-monthly", "name": "Monthly sales", "question": "Sales and orders by month",
             "sql": f"SELECT date_trunc('month', placed_at)::date AS month, round(sum(total_gbp), 2) AS sales_gbp, "
                    f"count(*) AS orders FROM orders WHERE {SALES} GROUP BY 1 ORDER BY 1"},
            {"id": "t-aov", "name": "Average order value by delivery option",
             "question": "Orders and average order value for standard and next-day delivery",
             "sql": f"SELECT delivery, count(*) AS orders, round(avg(total_gbp), 2) AS average_order_gbp "
                    f"FROM orders WHERE {SALES} GROUP BY 1 ORDER BY 2 DESC"},
        ],
        "benchmarks": [
            {"id": "b-orders", "question": "How many orders have been placed in total?",
             "sql": "SELECT count(*) AS orders FROM orders"},
            {"id": "b-fy27", "question": "What were total sales in FY27 so far?",
             "sql": f"SELECT round(sum(total_gbp), 2) AS sales_gbp FROM orders WHERE {SALES} "
                    "AND placed_at >= '2026-04-01' AND placed_at < '2027-04-01'"},
            {"id": "b-categories", "question": "How many products are there in each category?",
             "sql": "SELECT category, count(*) AS products FROM products GROUP BY 1"},
            {"id": "b-brand", "question": "Which brand has the highest sales?", "sql": f"{_BRAND_SALES} LIMIT 1"},
            {"id": "b-repeat", "question": "How many customers have placed more than three orders?",
             "sql": "SELECT count(*) AS customers FROM (SELECT customer_id FROM orders GROUP BY 1 "
                    "HAVING count(*) > 3) c"},
            {"id": "b-stockout", "question": "How many products are out of stock?",
             "sql": "SELECT count(*) AS products FROM products WHERE stock = 0"},
        ],
    },
    dashboard={
        "title": "Northwind shop: performance",
        "widgets": [
            {"id": "w-orders", "title": "Orders", "sql": "SELECT count(*) AS orders FROM orders",
             "viz": {"kind": "number", "y": ["orders"]}},
            {"id": "w-sales", "title": "Sales (£)",
             "sql": f"SELECT round(sum(total_gbp), 2) AS sales_gbp FROM orders WHERE {SALES}",
             "viz": {"kind": "number", "y": ["sales_gbp"]}},
            {"id": "w-aov", "title": "Average order (£)",
             "sql": f"SELECT round(avg(total_gbp), 2) AS average_order_gbp FROM orders WHERE {SALES}",
             "viz": {"kind": "number", "y": ["average_order_gbp"]}},
            {"id": "w-customers", "title": "Customers who ordered",
             "sql": "SELECT count(DISTINCT customer_id) AS customers FROM orders",
             "viz": {"kind": "number", "y": ["customers"]}},
            {"id": "w-month", "title": "Sales by month",
             "sql": f"SELECT to_char(date_trunc('month', placed_at), 'YYYY-MM') AS month, round(sum(total_gbp), 2) "
                    f"AS sales_gbp FROM orders WHERE {SALES} GROUP BY 1 ORDER BY 1",
             "viz": {"kind": "area", "x": "month", "y": ["sales_gbp"]}},
            {"id": "w-category", "title": "Sales by category",
             "sql": _BRAND_SALES.replace("p.brand", "p.category"),
             "viz": {"kind": "pie", "x": "category", "y": ["sales_gbp"]}},
            {"id": "w-delivery", "title": "Orders by delivery option",
             "sql": "SELECT delivery, count(*) AS orders FROM orders GROUP BY 1 ORDER BY 2 DESC",
             "viz": {"kind": "bar", "x": "delivery", "y": ["orders"]}},
            {"id": "w-brands", "title": "Top brands by sales", "sql": f"{_BRAND_SALES} LIMIT 8",
             "viz": {"kind": "bar", "x": "brand", "y": ["sales_gbp"]}},
        ],
    },
)


# ----- Northwind -----
def _northwind_views(g: str, s: str) -> str:
    """Northwind's tables, cleaned up: money rounded, a line's value worked out, a late flag, and no addresses, phone
    numbers, birth dates or photos. Orders and lines include the invented extra ones that `northwind.sh scale` adds."""
    order_cols = ("order_id, customer_id, employee_id, order_date, required_date, shipped_date, ship_via, freight, "
                  "ship_city, ship_country")
    return f"""CREATE VIEW {g}.orders AS
  SELECT order_id, customer_id, employee_id, order_date, required_date, shipped_date, ship_via AS shipper_id,
         round(freight::numeric, 2) AS freight_usd, ship_city, ship_country,
         shipped_date - order_date AS days_to_ship, shipped_date > required_date AS late
  FROM (SELECT {order_cols} FROM {s}.orders UNION ALL SELECT {order_cols} FROM {s}.orders_extra) o;
CREATE VIEW {g}.order_lines AS
  SELECT order_id, product_id, round(unit_price::numeric, 2) AS unit_price_usd, quantity, discount::numeric AS discount,
         line_total AS line_total_usd
  FROM (SELECT order_id, product_id, unit_price, quantity, discount, line_total FROM {s}.order_details
        UNION ALL SELECT order_id, product_id, unit_price, quantity, discount, line_total FROM {s}.order_details_extra) d;
CREATE VIEW {g}.products AS
  SELECT product_id, product_name, supplier_id, category_id, quantity_per_unit,
         round(unit_price::numeric, 2) AS unit_price_usd, units_in_stock, units_on_order, reorder_level,
         discontinued = 1 AS discontinued
  FROM {s}.products;
CREATE VIEW {g}.categories AS SELECT category_id, category_name, description FROM {s}.categories;
CREATE VIEW {g}.suppliers AS SELECT supplier_id, company_name, contact_name, city, country FROM {s}.suppliers;
CREATE VIEW {g}.customers AS SELECT customer_id, company_name, contact_name, city, region, country FROM {s}.customers;
CREATE VIEW {g}.employees AS
  SELECT employee_id, first_name, last_name, title, hire_date, city, country, reports_to FROM {s}.employees;
CREATE VIEW {g}.shippers AS SELECT shipper_id, company_name FROM {s}.shippers;
CREATE VIEW {g}.employee_territories AS SELECT employee_id, territory_id FROM {s}.employee_territories;
CREATE VIEW {g}.territories AS SELECT territory_id, territory_description, region_id FROM {s}.territories;
CREATE VIEW {g}.regions AS SELECT region_id, region_description FROM {s}.region;
COMMENT ON VIEW {g}.orders IS 'One row per order. Money in US dollars.';
COMMENT ON COLUMN {g}.orders.required_date IS 'When the customer needed it.';
COMMENT ON COLUMN {g}.orders.shipped_date IS 'When it was shipped; empty if not shipped yet.';
COMMENT ON COLUMN {g}.orders.shipper_id IS 'The shipping company. Join to shippers.';
COMMENT ON COLUMN {g}.orders.freight_usd IS 'What shipping cost. Not part of sales.';
COMMENT ON COLUMN {g}.orders.days_to_ship IS 'Days from order to shipment.';
COMMENT ON COLUMN {g}.orders.late IS 'Shipped after the required date.';
COMMENT ON VIEW {g}.order_lines IS 'One row per product in an order. Join to orders on order_id, to products on product_id.';
COMMENT ON COLUMN {g}.order_lines.discount IS 'A fraction: 0.15 is 15% off.';
COMMENT ON COLUMN {g}.order_lines.line_total_usd IS 'unit price times quantity, less the discount: the line''s sales.';
COMMENT ON VIEW {g}.products IS 'Every product, with its current list price and stock.';
COMMENT ON COLUMN {g}.products.reorder_level IS 'Reorder when units_in_stock falls to this level.';
COMMENT ON VIEW {g}.suppliers IS 'The companies products are bought from.';
COMMENT ON VIEW {g}.customers IS 'The companies that order.';
COMMENT ON VIEW {g}.employees IS 'Sales staff. reports_to is the manager''s employee_id.';
COMMENT ON VIEW {g}.employee_territories IS 'Which employee covers which territory.';
COMMENT ON VIEW {g}.territories IS 'Sales territories, each in a region.';"""


NW_SALES_BY = ("SELECT {col}, round(sum(l.line_total_usd), 2) AS sales_usd FROM order_lines l "
               "JOIN orders o USING (order_id) {join} GROUP BY 1 ORDER BY 2 DESC")

NORTHWIND = SpaceDef(
    key="northwind", schema="genie_northwind", source="northwind",
    views=("orders", "order_lines", "products", "categories", "suppliers", "customers", "employees", "shippers",
           "employee_territories", "territories", "regions"),
    joins=(("order_lines.order_id", "orders.order_id"), ("order_lines.product_id", "products.product_id"),
           ("products.supplier_id", "suppliers.supplier_id"), ("products.category_id", "categories.category_id"),
           ("orders.customer_id", "customers.customer_id"), ("orders.employee_id", "employees.employee_id"),
           ("orders.shipper_id", "shippers.shipper_id"), ("employees.reports_to", "employees.employee_id"),
           ("employee_territories.employee_id", "employees.employee_id"),
           ("employee_territories.territory_id", "territories.territory_id"),
           ("territories.region_id", "regions.region_id")),
    body=_northwind_views, check_table="orders_extra",
    script="./tools/northwind.sh", folder="northwind",
    policies=(("orders", "employee_id = ANY ({mine}::int[])"), ("orders_extra", "employee_id = ANY ({mine}::int[])"),
              ("order_details", "order_id IN (SELECT order_id FROM {s}.orders)"),
              ("order_details_extra", "order_id IN (SELECT order_id FROM {s}.orders_extra)")),
    note="Northwind Traders is Microsoft's classic sample database of a small food importer; its orders run from "
         "July 1996 to May 1998, plus invented orders in the same years if it has been scaled up.",
    space={
        "title": "Northwind Traders: sales and supply",
        "description": "Microsoft's classic sample database: orders, products, suppliers, employees, territories "
                       "and shippers of a small food importer, 1996 to 1998.",
        "instructions": [
            {"id": "i-sales", "source": "author",
             "text": "Sales mean the sum of order_lines.line_total_usd: unit price times quantity, less the discount. "
                     "Freight is a cost, not sales."},
            {"id": "i-years", "source": "author",
             "text": "The orders run from July 1996 to May 1998. For this year or last year, use the latest full "
                     "year in the data (1997) and say which year you used."},
            {"id": "i-late", "source": "author",
             "text": "A late shipment was shipped after its required date. An order with no shipped_date has not "
                     "shipped yet, and is neither late nor on time."},
            {"id": "i-stock", "source": "author",
             "text": "A product needs reordering when units_in_stock is at or below reorder_level and it is not "
                     "discontinued."},
        ],
        "samples": [
            "Who are our top suppliers by sales?",
            "How often are deliveries late, by shipper?",
            "What does shipping cost us, by country?",
            "Which products bring in the most sales?",
            "Which products need reordering?",
            "Which territories and regions sell the most?",
            "What is the average time from order to shipment, by employee?",
            "Draw a heat map of sales by category and month for the latest year.",
        ],
        "trusted": [
            {"id": "t-years", "name": "Sales by year", "question": "Sales and orders by year",
             "sql": "SELECT extract(year FROM o.order_date)::int AS year, round(sum(l.line_total_usd), 2) AS "
                    "sales_usd, count(DISTINCT o.order_id) AS orders FROM order_lines l JOIN orders o "
                    "USING (order_id) GROUP BY 1 ORDER BY 1"},
            {"id": "t-late", "name": "Late shipments by shipper",
             "question": "How many shipped orders each shipper delivered late, and what share",
             "sql": "SELECT s.company_name AS shipper, count(*) FILTER (WHERE o.late) AS late, count(*) AS shipped, "
                    "round(100.0 * count(*) FILTER (WHERE o.late) / count(*), 1) AS late_pct FROM orders o "
                    "JOIN shippers s USING (shipper_id) WHERE o.shipped_date IS NOT NULL GROUP BY 1 ORDER BY 4 DESC"},
        ],
        "benchmarks": [
            {"id": "b-orders", "question": "How many orders are there?", "sql": "SELECT count(*) AS orders FROM orders"},
            {"id": "b-customers", "question": "How many customers are there?",
             "sql": "SELECT count(*) AS customers FROM customers"},
            {"id": "b-1997", "question": "What were total sales in 1997?",
             "sql": "SELECT round(sum(l.line_total_usd), 2) AS sales_usd FROM order_lines l JOIN orders o "
                    "USING (order_id) WHERE o.order_date >= '1997-01-01' AND o.order_date < '1998-01-01'"},
            {"id": "b-units", "question": "Which product sold the most units?",
             "sql": "SELECT p.product_name, sum(l.quantity) AS units FROM order_lines l JOIN products p "
                    "USING (product_id) GROUP BY 1 ORDER BY 2 DESC LIMIT 1"},
            {"id": "b-shipper", "question": "Which shipper carried the most orders?",
             "sql": "SELECT s.company_name, count(*) AS orders FROM orders o JOIN shippers s USING (shipper_id) "
                    "GROUP BY 1 ORDER BY 2 DESC LIMIT 1"},
            {"id": "b-late", "question": "How many orders were shipped late?",
             "sql": "SELECT count(*) AS late FROM orders WHERE late"},
            {"id": "b-supplier", "question": "Which supplier's products brought in the most sales?",
             "sql": "SELECT su.company_name, round(sum(l.line_total_usd), 2) AS sales_usd FROM order_lines l "
                    "JOIN products p USING (product_id) JOIN suppliers su USING (supplier_id) GROUP BY 1 "
                    "ORDER BY 2 DESC LIMIT 1"},
        ],
    },
    dashboard={
        "title": "Northwind Traders: performance",
        "widgets": [
            {"id": "w-orders", "title": "Orders", "sql": "SELECT count(*) AS orders FROM orders",
             "viz": {"kind": "number", "y": ["orders"]}},
            {"id": "w-sales", "title": "Sales ($)",
             "sql": "SELECT round(sum(line_total_usd), 2) AS sales_usd FROM order_lines",
             "viz": {"kind": "number", "y": ["sales_usd"]}},
            {"id": "w-freight", "title": "Freight ($)", "sql": "SELECT round(sum(freight_usd), 2) AS freight_usd FROM orders",
             "viz": {"kind": "number", "y": ["freight_usd"]}},
            {"id": "w-late", "title": "Shipped late (%)",
             "sql": "SELECT round(100.0 * count(*) FILTER (WHERE late) / count(*), 1) AS late_pct FROM orders "
                    "WHERE shipped_date IS NOT NULL",
             "viz": {"kind": "number", "y": ["late_pct"]}},
            {"id": "w-month", "title": "Sales by month",
             # By day first: the month's name is then worked out once a day, not once for each of millions of lines.
             "sql": "SELECT to_char(day, 'YYYY-MM') AS month, round(sum(sales), 2) AS sales_usd FROM (SELECT "
                    "o.order_date AS day, sum(l.line_total_usd) AS sales FROM order_lines l JOIN orders o "
                    "USING (order_id) GROUP BY 1) d GROUP BY 1 ORDER BY 1",
             "viz": {"kind": "area", "x": "month", "y": ["sales_usd"]}},
            {"id": "w-category", "title": "Sales by category",
             "sql": "SELECT c.category_name, round(sum(l.line_total_usd), 2) AS sales_usd FROM order_lines l "
                    "JOIN products p USING (product_id) JOIN categories c USING (category_id) GROUP BY 1 "
                    "ORDER BY 2 DESC",
             "viz": {"kind": "pie", "x": "category_name", "y": ["sales_usd"]}},
            {"id": "w-shipper", "title": "Freight by shipper",
             "sql": "SELECT s.company_name AS shipper, round(sum(o.freight_usd), 2) AS freight_usd FROM orders o "
                    "JOIN shippers s USING (shipper_id) GROUP BY 1 ORDER BY 2 DESC",
             "viz": {"kind": "bar", "x": "shipper", "y": ["freight_usd"]}},
            {"id": "w-country", "title": "Top countries by sales",
             "sql": NW_SALES_BY.format(col="c.country", join="JOIN customers c USING (customer_id)") + " LIMIT 10",
             "viz": {"kind": "bar", "x": "country", "y": ["sales_usd"]}},
        ],
    },
)

SPACES: dict[str, SpaceDef] = {s.key: s for s in (SHOP, NORTHWIND)}
