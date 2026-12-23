import type { Aggregate, Query, Schema } from 'mongoose';

/**
 * Defence in depth for tenant isolation. On a tenant-owned collection every query must filter by
 * `organizationId`, or opt out by name with `{ crossTenant: 'reason' }`. A forgotten filter becomes
 * an exception in development and tests instead of a data leak in production.
 */
export function tenantGuard(schema: Schema): void {
  const assertScoped = (filter: Record<string, unknown>, options: Record<string, unknown>, op: string) => {
    if (options.crossTenant || filter.organizationId !== undefined) return;
    throw new Error(`Tenant guard: ${op} without organizationId`);
  };
  schema.pre(
    [
      'find',
      'findOne',
      'countDocuments',
      'distinct',
      'findOneAndUpdate',
      'findOneAndDelete',
      'updateOne',
      'updateMany',
      'deleteOne',
      'deleteMany',
    ],
    { query: true, document: false },
    function (this: Query<unknown, unknown>) {
      assertScoped(this.getFilter(), this.getOptions(), (this as unknown as { op: string }).op);
    },
  );
  schema.pre('aggregate', function (this: Aggregate<unknown>) {
    const first = this.pipeline()[0] as { $match?: Record<string, unknown> } | undefined;
    assertScoped(first?.$match ?? {}, this.options as Record<string, unknown>, 'aggregate');
  });
}
