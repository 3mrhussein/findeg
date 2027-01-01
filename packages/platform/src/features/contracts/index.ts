import { z } from 'zod';

/**
 * Shared envelope schema for every versioned platform outbox event (ADR-0022).
 * Consumers tolerate redelivery and dispatch by `type` + `version`.
 */
export const EVENT_ENVELOPE_SCHEMA = z.object({
  eventId: z.string().min(1),
  version: z.number().int().positive(),
  type: z.string().min(1),
  payload: z.record(z.string(), z.unknown()),
});

export type EventEnvelope<
  TType extends string = string,
  TVersion extends number = number,
  TPayload extends Record<string, unknown> = Record<string, unknown>,
> = {
  readonly eventId: string;
  readonly version: TVersion;
  readonly type: TType;
  readonly payload: TPayload;
};

/**
 * Builds a strict Zod schema for a versioned domain/platform event contract.
 */
export function createEventEnvelopeSchema<
  TType extends string,
  TVersion extends number,
  TPayload extends z.ZodRawShape,
>(type: TType, version: TVersion, payloadShape: TPayload) {
  return z.object({
    eventId: z.string().min(1),
    version: z.literal(version),
    type: z.literal(type),
    payload: z.object(payloadShape),
  });
}

export interface EventContract<
  TType extends string,
  TVersion extends number,
  TPayloadSchema extends z.ZodType<Record<string, unknown>>,
> {
  readonly type: TType;
  readonly version: TVersion;
  readonly schema: z.ZodObject<{
    eventId: z.ZodString;
    version: z.ZodLiteral<TVersion>;
    type: z.ZodLiteral<TType>;
    payload: TPayloadSchema;
  }>;
  readonly parse: (input: unknown) => {
    eventId: string;
    version: TVersion;
    type: TType;
    payload: z.infer<TPayloadSchema>;
  };
}

/**
 * Defines a reusable, versioned event contract backed by Zod validation.
 */
export function defineEventContract<
  TType extends string,
  TVersion extends number,
  TPayload extends z.ZodRawShape,
>(type: TType, version: TVersion, payloadShape: TPayload) {
  const schema = createEventEnvelopeSchema(type, version, payloadShape);
  return {
    type,
    version,
    schema,
    parse(input: unknown) {
      return schema.parse(input);
    },
    safeParse(input: unknown) {
      return schema.safeParse(input);
    },
  };
}
