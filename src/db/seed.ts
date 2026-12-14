import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import { organizations } from './schema.ts';

let initPromise: Promise<void> | null = null;

/**
 * Ensures the core Prime Renewables platform owner organization exists on a fresh database.
 * Demo stations, demo chargers, demo sessions, and sample data seeding are completely removed.
 */
export async function ensureSeedData(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const existing = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.code, 'PRIME-RENEW'))
      .limit(1);

    if (existing.length === 0) {
      await db
        .insert(organizations)
        .values({
          code: 'PRIME-RENEW',
          name: 'Prime Renewables Pvt. Ltd.',
          type: 'PLATFORM_OWNER',
          contactEmail: 'anil.prenew@gmail.com',
          contactPhone: '+977-1-5970123',
          address: 'Kathmandu, Nepal',
          status: 'ACTIVE',
          isDemo: false,
        })
        .onConflictDoNothing({ target: organizations.code });
    }
  })();

  try {
    await initPromise;
  } catch (err) {
    initPromise = null;
    throw err;
  }
}
