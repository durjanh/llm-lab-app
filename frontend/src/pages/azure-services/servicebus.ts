/* Service Bus with peek-lock: a receiver holds a message for the lock duration and settles it when done. Work that
   outlasts the lock loses it: the message goes back to the queue and is delivered again, so the work can happen twice
   unless the handler is idempotent. A message delivered too many times is dead-lettered. */

export interface QueueSettings {
  messages: number;
  receivers: number;
  lockSeconds: number;
  maxDeliveries: number;
  /** Seconds each message's work takes: most are quick, every fourth is a slow model call. */
  slowSeconds: number;
  renewLock: boolean;
  idempotent: boolean;
  /** One message that always fails (a poison message). */
  poison: boolean;
}

export interface Outcome {
  completed: number;
  /** Times the work's effect (sending a summary, charging, writing) happened. */
  effects: number;
  /** Effects beyond one per message: the work done twice. */
  duplicates: number;
  deadLettered: number;
  deliveries: number;
  seconds: number;
  log: string[];
}

interface Held {
  id: number;
  until: number;
  done: number;
  receiver: number;
}

export function run(s: QueueSettings): Outcome {
  const work = (id: number) => (id % 4 === 3 ? s.slowSeconds : 5);
  const queue: number[] = Array.from({ length: s.messages }, (_, i) => i);
  const deliveries = new Map<number, number>();
  const settled = new Set<number>();
  const doneOnce = new Set<number>();
  const busy: (Held | null)[] = new Array(s.receivers).fill(null);
  const out: Outcome = { completed: 0, effects: 0, duplicates: 0, deadLettered: 0, deliveries: 0, seconds: 0, log: [] };
  const note = (t: number, text: string) => out.log.length < 60 && out.log.push(`${t}s: ${text}`);
  const locked = new Map<number, number>(); // message -> receiver holding the current lock
  for (let t = 0; t < 3600 && (queue.length || busy.some(Boolean)); t++) {
    // Locks that ran out put their message back, for someone else
    for (const [id, receiver] of [...locked]) {
      const h = busy[receiver];
      if (h && h.id === id && !s.renewLock && t >= h.until && t < h.done) {
        locked.delete(id);
        queue.push(id);
        note(t, `message ${id}: the lock ran out while receiver ${receiver} was still working; it is delivered again`);
      }
    }
    // Work that finishes now
    busy.forEach((h, r) => {
      if (!h || t < h.done) return;
      busy[r] = null;
      if (s.poison && h.id === 0) {
        if (locked.get(h.id) === r) {
          locked.delete(h.id);
          if ((deliveries.get(h.id) ?? 0) >= s.maxDeliveries) {
            out.deadLettered++;
            settled.add(h.id);
            note(t, `message 0: failed ${s.maxDeliveries} times: dead-lettered for a person to look at`);
          } else queue.push(h.id); // abandoned: back on the queue
        }
        return;
      }
      if (!(s.idempotent && doneOnce.has(h.id))) {
        out.effects++;
        if (doneOnce.has(h.id)) out.duplicates++;
      }
      doneOnce.add(h.id);
      if (locked.get(h.id) === r && !settled.has(h.id)) {
        locked.delete(h.id);
        settled.add(h.id);
        out.completed++;
      } else if (!settled.has(h.id))
        note(t, `message ${h.id}: receiver ${r} finished, but its lock was lost: complete() fails`);
    });
    // Free receivers take the next message
    busy.forEach((h, r) => {
      if (h || !queue.length) return;
      const id = queue.shift()!;
      if (settled.has(id)) return;
      const n = (deliveries.get(id) ?? 0) + 1;
      deliveries.set(id, n);
      out.deliveries++;
      if (n > s.maxDeliveries) {
        out.deadLettered++;
        settled.add(id);
        note(t, `message ${id}: delivered ${s.maxDeliveries} times without being completed: dead-lettered`);
        return;
      }
      locked.set(id, r);
      busy[r] = { id, until: t + s.lockSeconds, done: t + work(id), receiver: r };
    });
    out.seconds = t;
  }
  return out;
}

export const SERVICE_BUS_CODE = `from azure.identity import DefaultAzureCredential
from azure.servicebus import AutoLockRenewer, ServiceBusClient

bus = ServiceBusClient("<namespace>.servicebus.windows.net", DefaultAzureCredential())
renewer = AutoLockRenewer(max_lock_renewal_duration=600)  # keeps the lock while a slow model call runs

with bus.get_queue_receiver("summaries", auto_lock_renewer=renewer) as receiver:  # peek-lock by default
    for message in receiver:
        if already_done(message.message_id):  # delivery is at least once: make the work idempotent
            receiver.complete_message(message)
            continue
        try:
            summarise(str(message))
            mark_done(message.message_id)
            receiver.complete_message(message)
        except TransientError:
            receiver.abandon_message(message)  # back on the queue; after max deliveries, the dead-letter queue`;
