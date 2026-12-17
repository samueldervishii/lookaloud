/** A total for all visitors together, so a leaked token can't run up a big bill. Resets at midnight. */
export class DailyLimit {
  #max: number;
  #day = "";
  #used = 0;

  constructor(max: number) {
    this.#max = max;
  }

  /** Returns false, and counts nothing, if this would go over the limit. */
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

/**
 * Who a request counts against. One IPv6 customer gets at least a whole /64 network,
 * so counting single IPv6 addresses would let them dodge the rate limit.
 */
export function visitorKey(ip: string): string {
  if (!ip.includes(":") || ip.startsWith("::ffff:")) return ip;
  const start = ip.split("::")[0]!.split(":");
  return [...start, "0", "0", "0", "0"].slice(0, 4).map((group) => group || "0").join(":");
}
