/** Suggest known fields in autocomplete while still accepting any string. */
export type StreamFieldName<Known extends string = string>
  = Known | (string & Record<never, never>);

/** Listen to one signature field, optionally scoped to a Predict via predictId. */
export interface StreamListener<Known extends string = string> {
  readonly field: StreamFieldName<Known>;
  /** When set, only deltas from that Predict are accepted; omit to match every Predict. */
  readonly predictId?: string;
}

/** A field name string is shorthand for `{ field }`. */
export type StreamListenerInput<Known extends string = string>
  = | StreamFieldName<Known>
    | StreamListener<Known>;

export function toStreamListener(listener: StreamListenerInput): StreamListener {
  return typeof listener === "string" ? { field: listener } : listener;
}

export interface FieldDelta {
  readonly type: "field-delta";
  readonly field: string;
  readonly delta: string;
  readonly predictId?: string;
  readonly end?: boolean;
}

export interface FieldStream {
  readonly fields: readonly string[];
  readonly listeners?: readonly StreamListener[];
  readonly emit: (event: FieldDelta) => Promise<void>;
}

/** True when any listener accepts this field (and optional predictId). */
export function matchesStreamListener(
  listeners: readonly StreamListener[],
  event: Pick<FieldDelta, "field" | "predictId">,
): boolean {
  return listeners.some((listener) =>
    listener.field === event.field
    && (listener.predictId === undefined || listener.predictId === event.predictId));
}

/** Deduped field names from listeners — used by adapters to decide what to parse. */
export function listenerFields(listeners: readonly StreamListenerInput[]): string[] {
  return [...new Set(listeners.map((listener) => toStreamListener(listener).field))];
}
