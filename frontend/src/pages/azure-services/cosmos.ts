/* Cosmos DB for NoSQL: where items land by partition key, what a lookup costs in Request Units, and which reads an
   account allows. The charges follow the shape of Microsoft's published examples (a 1 KB point read is 1 RU and a 100 KB
   one about 10; a query pays for every partition it visits and what it reads; strong reads cost twice) and are an
   illustration, not a bill. */

export type PartitionKey = '/category' | '/id' | '/customerId';
export const KEYS: PartitionKey[] = ['/category', '/id', '/customerId'];
export const PARTITIONS = 4;

export interface Ticket {
  id: string;
  customerId: string;
  category: string;
}

/** 500 invented tickets from 120 customers; most are about billing, as support tickets usually are. */
export function tickets(): Ticket[] {
  const categories = [
    'billing',
    'billing',
    'billing',
    'billing',
    'billing',
    'delivery',
    'delivery',
    'returns',
    'account',
  ];
  return Array.from({ length: 500 }, (_, i) => ({
    id: `t${i}`,
    customerId: `c${(i * 37) % 120}`,
    category: categories[(i * 7) % categories.length],
  }));
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
const valueOf = (t: Ticket, key: PartitionKey) =>
  key === '/id' ? t.id : key === '/category' ? t.category : t.customerId;
export const partitionOf = (t: Ticket, key: PartitionKey) => hash(valueOf(t, key)) % PARTITIONS;

/** How many tickets land in each physical partition. */
export function spread(all: Ticket[], key: PartitionKey): number[] {
  const out = new Array<number>(PARTITIONS).fill(0);
  for (const t of all) out[partitionOf(t, key)]++;
  return out;
}

export interface Lookup {
  partitions: number;
  items: number;
  ru: number;
}
const QUERY_BASE = 2.3; // a query's own cost in each partition it visits
const PER_KB = 0.35;

/** The common question, "this customer's tickets": one partition when the key is the customer, all of them when not. */
export function customerQuery(all: Ticket[], key: PartitionKey, customer: string, itemKb: number): Lookup {
  const mine = all.filter((t) => t.customerId === customer);
  const partitions = key === '/customerId' ? 1 : PARTITIONS;
  return { partitions, items: mine.length, ru: round(partitions * QUERY_BASE + mine.length * itemKb * PER_KB) };
}

/** A read of one item by its id and partition key: no query at all. 1 RU for 1 KB, growing slowly with size. */
export const pointRead = (itemKb: number): number => round(1 + 0.09 * Math.max(0, itemKb - 1));

/** Writing one item: about 5 RU for 1 KB, growing slowly with size, and more for every path that is indexed. */
export const writeCost = (itemKb: number, indexedPaths: number): number =>
  round(5 + 0.45 * Math.max(0, itemKb - 1) + 0.4 * indexedPaths);

export type Consistency = 'Strong' | 'Bounded staleness' | 'Session' | 'Consistent prefix' | 'Eventual';
export const LEVELS: Consistency[] = ['Strong', 'Bounded staleness', 'Session', 'Consistent prefix', 'Eventual'];

/** A client may ask for the account's level or a weaker one; stronger is refused. Strong and bounded staleness read
 *  from two replicas, so they cost twice. */
export function read(account: Consistency, client: Consistency): { allowed: boolean; ruTimes: number } {
  const allowed = LEVELS.indexOf(client) >= LEVELS.indexOf(account);
  return { allowed, ruTimes: allowed && LEVELS.indexOf(client) <= 1 ? 2 : 1 };
}

const round = (v: number) => Math.round(v * 100) / 100;

export const COSMOS_CODE = `from azure.cosmos import CosmosClient
from azure.identity import DefaultAzureCredential

client = CosmosClient("https://<account>.documents.azure.com", DefaultAzureCredential())
tickets = client.get_database_client("support").get_container_client("tickets")  # partition key /customerId

one = tickets.read_item("t7", partition_key="c7")  # a point read: the cheapest lookup there is
print(tickets.client_connection.last_response_headers["x-ms-request-charge"])  # what it cost, in RU

mine = tickets.query_items(  # one partition, and only the fields the answer needs: no embedding
    "SELECT c.id, c.subject, c.status FROM c WHERE c.customerId = @c",
    parameters=[{"name": "@c", "value": "c7"}], partition_key="c7")`;
