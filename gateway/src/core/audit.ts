import type { Decision } from "./policy.js";

export interface AuditEvent {
  at: string;
  brandId: string;
  /** "system", or "agent:<UCP-Agent profile URL>". */
  actor: string;
  action: string;
  subjectId?: string;
  decision?: Decision;
  data?: Record<string, unknown>;
}

/** Append-only record of every agent-facing decision. */
export interface AuditLog {
  append(event: Omit<AuditEvent, "at">): Promise<void>;
  list(filter?: { subjectId?: string }): Promise<AuditEvent[]>;
}

export class InMemoryAuditLog implements AuditLog {
  private readonly events: AuditEvent[] = [];
  constructor(private readonly now: () => Date = () => new Date()) {}

  async append(event: Omit<AuditEvent, "at">): Promise<void> {
    this.events.push(Object.freeze({ ...event, at: this.now().toISOString() }));
  }

  async list(filter?: { subjectId?: string }): Promise<AuditEvent[]> {
    return this.events.filter((e) => !filter?.subjectId || e.subjectId === filter.subjectId);
  }
}
