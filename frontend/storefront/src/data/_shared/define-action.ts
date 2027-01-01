import 'server-only';
import { unstable_rethrow } from 'next/navigation';
import { err, ok, type Result } from '@findeg/domain-errors';
import {
  adminSession,
  hasPermission,
  type PermissionCode,
  type SessionPayload,
} from '@findeg/identity';
import { PLATFORM_ERROR_CODES, type PlatformErrorCode } from '@findeg/platform';
import type { z } from 'zod';
import { getSession } from '@lib/session';

export type ActionRealm =
  | { readonly realm: 'staff'; readonly permission: PermissionCode }
  | { readonly realm: 'customer' }
  | { readonly realm: 'partner' }
  | { readonly realm: 'guest-order' }
  | { readonly realm: 'public' };

export type ActionActor =
  | {
      readonly realm: 'staff';
      readonly userId: number;
      readonly permissionCodes: readonly string[];
      readonly activeRoleIds: readonly string[];
      readonly session: SessionPayload;
    }
  | {
      readonly realm: 'customer';
      readonly userId: number;
      readonly session: SessionPayload;
    }
  | {
      readonly realm: 'partner';
      readonly userId: number;
      readonly email: string;
      readonly organizationId: string | undefined;
      readonly session: SessionPayload;
    }
  | {
      readonly realm: 'guest-order';
      readonly userId: number;
      readonly subjectId: string | undefined;
      readonly session: SessionPayload;
    }
  | {
      readonly realm: 'public';
    };

export type ActionActorForRealm<TRealm extends ActionRealm> = Extract<
  ActionActor,
  { readonly realm: TRealm['realm'] }
>;

export interface DefineActionConfig<
  TRealm extends ActionRealm,
  TSchema extends z.ZodType,
  TOutput,
  TError extends string = PlatformErrorCode,
> {
  readonly realm: TRealm;
  readonly input: TSchema;
  readonly handler: (args: {
    readonly input: z.output<TSchema>;
    readonly actor: ActionActorForRealm<TRealm>;
  }) => Promise<Result<TOutput, TError>> | Result<TOutput, TError>;
}

async function resolveActor(realm: ActionRealm): Promise<Result<ActionActor, PlatformErrorCode>> {
  if (realm.realm === 'public') {
    return ok({ realm: 'public' });
  }

  const session = await getSession();
  if (!session) {
    return err(PLATFORM_ERROR_CODES.AUTH_UNAUTHENTICATED);
  }

  switch (realm.realm) {
    case 'staff':
      if (!adminSession(session) || !hasPermission(session, realm.permission)) {
        return err(PLATFORM_ERROR_CODES.AUTH_FORBIDDEN);
      }
      return ok({
        realm: 'staff',
        userId: session.userId,
        permissionCodes: session.permissionCodes ?? [],
        activeRoleIds: session.activeRoleIds ?? [],
        session,
      });

    case 'customer':
      if (session.portalRole !== 'customer' || session.actorType === 'guest') {
        return err(PLATFORM_ERROR_CODES.AUTH_FORBIDDEN);
      }
      return ok({
        realm: 'customer',
        userId: session.userId,
        session,
      });

    case 'partner':
      // Phase 5 tightens partner JWT claims; until then any signed-in non-guest user proceeds
      // and `@findeg/partners` enforces per-partner membership and role ownership.
      if (session.actorType === 'guest') {
        return err(PLATFORM_ERROR_CODES.AUTH_FORBIDDEN);
      }
      return ok({
        realm: 'partner',
        userId: session.userId,
        email: session.user.email,
        organizationId: session.organizationId,
        session,
      });

    case 'guest-order':
      if (session.actorType !== 'guest') {
        return err(PLATFORM_ERROR_CODES.AUTH_FORBIDDEN);
      }
      return ok({
        realm: 'guest-order',
        userId: session.userId,
        subjectId: session.subjectId,
        session,
      });
  }
}

/**
 * Wraps a Next.js Server Action with Zod validation, Identity realm/permission checks,
 * typed `Result` returns, and `redirect`/`notFound` control-flow passthrough (ADR-0023).
 */
export function defineAction<
  TRealm extends ActionRealm,
  TSchema extends z.ZodType,
  TOutput,
  TError extends string = PlatformErrorCode,
>(config: DefineActionConfig<TRealm, TSchema, TOutput, TError>) {
  return async (
    rawInput: z.input<TSchema>,
  ): Promise<Result<TOutput, TError | PlatformErrorCode>> => {
    const parsed = config.input.safeParse(rawInput);
    if (!parsed.success) {
      return err(PLATFORM_ERROR_CODES.VALIDATION_INVALID_INPUT, {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }

    const actorResult = await resolveActor(config.realm);
    if (!actorResult.ok) {
      return actorResult;
    }

    try {
      return await config.handler({
        input: parsed.data,
        actor: actorResult.data as ActionActorForRealm<TRealm>,
      });
    } catch (error) {
      unstable_rethrow(error);
      throw error;
    }
  };
}
