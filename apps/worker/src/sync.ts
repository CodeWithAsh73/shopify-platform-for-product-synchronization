import { Queue, Worker } from "bullmq";
import { QUEUE_NAMES, type createRedisConnection } from "@relay/queue";
import type { Logger } from "pino";
type Ticket = {
  eventId: string;
  organizationId: string;
  storeId: string;
  listingId: string;
  revision: number;
  dispatch: number;
};
export function startSync(
  connection: ReturnType<typeof createRedisConnection>,
  origin: string,
  secret: string,
  logger: Logger,
  queueName: string = QUEUE_NAMES.drafts,
) {
  const url = new URL("/api/v1/internal/sync/", origin);
  if (url.protocol !== "https:" && url.hostname !== "localhost")
    throw Error("Trusted API origin required");
  async function call(path: string, data: unknown) {
    const r = await fetch(new URL(path, url), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(40000),
      headers: {
        Authorization: "Bearer " + secret,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    });
    if (!r.ok) throw Error("Sync service unavailable");
    return r.json();
  }
  const queue = new Queue<Ticket>(queueName, { connection });
  const consumer = new Worker<Ticket>(
    queueName,
    async (job) => {
      if (job.name !== "project") throw Error("Unknown delivery");
      try {
        await call("deliver", job.data);
      } catch {
        throw Error("Delivery not confirmed");
      }
    },
    { connection, concurrency: 1 },
  );
  queue.on("error", () => logger.warn("Draft queue unavailable"));
  consumer.on("error", () => logger.warn("Draft processor unavailable"));
  consumer.on("failed", () => logger.warn("Draft delivery interrupted"));
  let stopping = false;
  let timer: NodeJS.Timeout | undefined;
  let pending: Promise<void> | undefined;
  async function poll() {
    let wait = 30000;
    try {
      const { tickets } = (await call("claim", {})) as { tickets: Ticket[] };
      if (tickets.length) {
        await queue.addBulk(
          tickets.map((data) => ({
            name: "project",
            data,
            opts: {
              jobId: "draft-" + data.eventId + "-" + data.dispatch,
              attempts: 3,
              backoff: { type: "exponential", delay: 2000 },
              removeOnComplete: true,
              removeOnFail: true,
            },
          })),
        );
        await call("ack", tickets);
        wait = 5000;
      }
    } catch {
      logger.warn(
        "Draft dispatch unavailable. Pending work will be recovered.",
      );
    } finally {
      if (!stopping)
        timer = setTimeout(() => {
          pending = poll();
        }, wait);
    }
  }
  pending = poll();
  return async () => {
    stopping = true;
    clearTimeout(timer);
    await Promise.all([pending, consumer.close()]);
    await queue.close();
  };
}
