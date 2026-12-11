// src/lib/prisma.ts
//
// Prisma Client singleton.
//
// Next.js dev mode hot-reloads modules on every edit, and each serverless
// invocation on Vercel may reuse a warm module scope. Creating a new
// PrismaClient per reload/invocation opens a new pool every time and quickly
// exhausts the database connection limit. Caching the instance on `globalThis`
// keeps exactly one client per process.
import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

/**
 * Connections each server instance may open to the database. The functions run with
 * Vercel Fluid compute: one instance answers many requests at the same time, so with
 * the pooler's usual `connection_limit=1` every request (and every query of a
 * request) waited in line behind the others. Supabase's pooler (Supavisor, transaction
 * mode) shares its own connections between clients, so a few per instance is safe.
 * Override with PRISMA_CONNECTION_LIMIT; 0 keeps DATABASE_URL as it is.
 */
const DEFAULT_CONNECTION_LIMIT = 5;

function databaseUrl(): string | undefined {
  const raw = process.env.DATABASE_URL;
  if (!raw) return undefined;
  const wanted = Number(process.env.PRISMA_CONNECTION_LIMIT ?? DEFAULT_CONNECTION_LIMIT);
  if (!Number.isInteger(wanted) || wanted <= 0) return raw;
  try {
    const url = new URL(raw);
    url.searchParams.set("connection_limit", String(wanted));
    return url.toString();
  } catch {
    return raw;
  }
}

function createPrismaClient(): PrismaClient {
  const url = databaseUrl();
  return new PrismaClient({
    log: process.env.NODE_ENV === "production" ? ["error"] : ["error", "warn"],
    ...(url ? { datasources: { db: { url } } } : {}),
  });
}

export const prisma: PrismaClient = globalForPrisma.prisma ?? createPrismaClient();

// In production each lambda already has its own module scope, so the global
// cache is only needed to survive dev-server hot reloads.
if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

export default prisma;
