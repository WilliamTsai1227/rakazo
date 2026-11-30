import type { AdapterContext, SecretStore } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import { runAsSystem } from "@rakazo/db";

/** The deployment's OpenID Connect client, which can renew a signed-in person's access. */
export interface SignInClient {
  issuer: string;
  clientId: string;
  clientSecret: string;
}

/** The refresh token a person's own sign-in granted, kept so connectors can act as them. */
export const SIGN_IN_DELEGATION_SECRET_KIND = "sign_in_delegation";

/** Read only when all three are set, as the API requires for sign-in itself. */
export function signInClientFromEnv(source: NodeJS.ProcessEnv): SignInClient | undefined {
  const issuer = source.OIDC_ISSUER?.trim();
  const clientId = source.OIDC_CLIENT_ID?.trim();
  const clientSecret = source.OIDC_CLIENT_SECRET?.trim();
  return issuer && clientId && clientSecret ? { issuer, clientId, clientSecret } : undefined;
}

type DelegationDeps = { prisma: PrismaClient; secrets: SecretStore };

function delegationContext(userId: string, signal?: AbortSignal): AdapterContext {
  return {
    operationId: "sign-in-delegation",
    traceId: "sign-in-delegation",
    spaceId: "",
    userId,
    signal: signal ?? new AbortController().signal,
  };
}

/** Replaces the person's stored refresh token with the one their latest sign-in granted. */
export async function storeSignInRefreshToken(
  deps: DelegationDeps,
  userId: string,
  refreshToken: string,
): Promise<void> {
  const stored = await deps.secrets.put(refreshToken, delegationContext(userId));
  await runAsSystem("store a sign-in refresh token", () =>
    deps.prisma.$transaction(async (tx) => {
      await tx.secret.deleteMany({
        where: { userId, spaceId: null, kind: SIGN_IN_DELEGATION_SECRET_KIND },
      });
      await tx.secret.create({
        data: {
          id: stored.id,
          userId,
          spaceId: null,
          kind: SIGN_IN_DELEGATION_SECRET_KIND,
          ciphertext: stored.ciphertext,
        },
      });
    }),
  );
}

/** The person's stored refresh token, or undefined when they have not signed in this way. */
export async function loadSignInRefreshToken(
  deps: DelegationDeps,
  userId: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const row = await deps.prisma.secret.findFirst({
    where: { userId, spaceId: null, kind: SIGN_IN_DELEGATION_SECRET_KIND },
    orderBy: { createdAt: "desc" },
    select: { id: true, ciphertext: true },
  });
  if (!row) return undefined;
  return deps.secrets.load(row.ciphertext, { recordId: row.id, signal });
}

export async function hasSignInRefreshToken(
  deps: Pick<DelegationDeps, "prisma">,
  userId: string,
): Promise<boolean> {
  const row = await deps.prisma.secret.findFirst({
    where: { userId, spaceId: null, kind: SIGN_IN_DELEGATION_SECRET_KIND },
    select: { id: true },
  });
  return row !== null;
}
