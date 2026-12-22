import type { FastifyRateLimitStoreCtor } from "@fastify/rate-limit";
import type { Redis } from "./redis.ts";

/** A total for all visitors together, so a leaked token can't run up a big bill. */
export interface Limit {
  /** Returns false, and counts nothing, if this would go over the limit. */
  take(amount?: number): boolean | Promise<boolean>;
}

/** Counts in memory, for a single server that keeps running. Resets at midnight. */
export class DailyLimit implements Limit {
  #max: number;
  #day = "";
  #used = 0;

  constructor(max: number) {
    this.#max = max;
  }

  take(amount = 1): boolean {
    const today = new Date().toDateString();
    if (today !== this.#day) {
      this.#day = today;
      this.#used = 0;
    }
    if (this.#used + amount > this.#max) return false;
    this.#used += amount;
    return true;
  }
}

const TWO_DAYS_S = 2 * 24 * 60 * 60;

/** Counts in Redis, so all copies of the server share one total. Resets at midnight UTC. */
export class SharedDailyLimit implements Limit {
  #redis: Redis;
  #name: string;
  #max: number;

  constructor(redis: Redis, name: string, max: number) {
    this.#redis = redis;
    this.#name = name;
    this.#max = max;
  }

  async take(amount = 1): Promise<boolean> {
    const key = `glasses:${this.#name}:${new Date().toISOString().slice(0, 10)}`;
    // Counting first means that two requests at once can't both get the last one.
    const [used] = await this.#redis([
      ["INCRBY", key, amount],
      ["EXPIRE", key, TWO_DAYS_S],
    ]);
    if (Number(used) <= this.#max) return true;
    await this.#redis([["DECRBY", key, amount]]);
    return false;
  }
}

const MAX_REMEMBERED_VISITORS = 1000;

/** Lets @fastify/rate-limit count in Redis, so all copies of the server share the counts. */
export function sharedRateLimitStore(redis: Redis): FastifyRateLimitStoreCtor {
  return class Store {
    #scope: string;
    /** Until when visitors are over the limit. Saves asking Redis about every further request. */
    #blockedUntil = new Map<string, number>();

    constructor(_options: unknown, scope = "api") {
      this.#scope = scope;
    }

    incr(
      visitor: string,
      callback: (error: Error | null, result?: { current: number; ttl: number }) => void,
      timeWindow: number,
      max: number,
    ): void {
      this.#count(visitor, timeWindow, max).then(
        (result) => callback(null, result),
        (error) => callback(error),
      );
    }

    /** A route with its own limit gets its own counts. */
    child(route: object) {
      const { method, url } = (route as { routeInfo: { method: string; url: string } }).routeInfo;
      return new Store(route, `${method}${url}`);
    }

    async #count(visitor: string, timeWindow: number, max: number) {
      const blockedFor = (this.#blockedUntil.get(visitor) ?? 0) - Date.now();
      if (blockedFor > 0) return { current: max + 1, ttl: blockedFor };

      const key = `glasses:rate:${this.#scope}:${visitor}`;
      const [, count, timeLeft] = await redis([
        ["SET", key, 0, "PX", timeWindow, "NX"],
        ["INCR", key],
        ["PTTL", key],
      ]);
      const current = Number(count);
      const ttl = Number(timeLeft);
      if (current > max) {
        if (this.#blockedUntil.size >= MAX_REMEMBERED_VISITORS) this.#blockedUntil.clear();
        this.#blockedUntil.set(visitor, Date.now() + ttl);
      }
      return { current, ttl };
    }
  };
}

/**
 * Who a request counts against. One IPv6 customer gets at least a whole /64 network,
 * so counting single IPv6 addresses would let them dodge the rate limit.
 */
export function visitorKey(ip: string): string {
  if (!ip.includes(":") || ip.startsWith("::ffff:")) return ip;
  const start = ip.split("::")[0]!.split(":");
  return [...start, "0", "0", "0", "0"]
    .slice(0, 4)
    .map((group) => group || "0")
    .join(":");
}
