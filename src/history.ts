import type { Turn } from "./claude.ts";

const MAX_TURNS = 5;
const MAX_SESSIONS = 50;

/** Recent turns per session, in memory only. Photos are never kept. */
export class History {
  #sessions = new Map<string, Turn[]>();

  get(sessionId: string): Turn[] {
    return this.#sessions.get(sessionId) ?? [];
  }

  add(sessionId: string, turn: Turn): void {
    const turns = [...this.get(sessionId), turn].slice(-MAX_TURNS);
    // Re-inserting moves the session to the end, so the first key is the stalest.
    this.#sessions.delete(sessionId);
    this.#sessions.set(sessionId, turns);
    if (this.#sessions.size > MAX_SESSIONS) {
      const [stalest] = this.#sessions.keys();
      this.#sessions.delete(stalest!);
    }
  }
}
