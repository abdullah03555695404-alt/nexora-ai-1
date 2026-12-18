import type { PgClient, PgPool } from '../../agents/postgresQueue.ts';

export interface TenantContext {
  tenantId: string;
}

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validateTenantId(value: string): string {
  const tenantId = value.trim();
  if (!UUID.test(tenantId)) throw new Error('INVALID_TENANT_ID');
  return tenantId;
}

/**
 * Run all tenant-owned SQL in one transaction. set_config(..., true) is
 * transaction-local and cannot leak to the next pooled connection borrower.
 * The callback must use only the supplied client, never pool.query().
 */
export async function withTenant<T>(
  pool: PgPool,
  context: TenantContext,
  operation: (client: PgClient) => Promise<T>
): Promise<T> {
  const tenantId = validateTenantId(context.tenantId);
  const client = await pool.connect();
  let transactionOpen = false;

  try {
    await client.query('BEGIN');
    transactionOpen = true;
    await client.query(
      "SELECT set_config('app.tenant_id', $1, true)",
      [tenantId]
    );

    const result = await operation(client);
    await client.query('COMMIT');
    transactionOpen = false;
    return result;
  } catch (error) {
    if (transactionOpen) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Keep the original query/transaction error.
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function getCurrentTenant(
  client: PgClient
): Promise<string | null> {
  const result = await client.query<{ tenant_id: string | null }>(
    "SELECT NULLIF(current_setting('app.tenant_id', true), '') AS tenant_id"
  );
  return result.rows[0]?.tenant_id ?? null;
}
