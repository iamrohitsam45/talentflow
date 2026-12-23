import type { ClientSession, HydratedDocument, Model, PipelineStage, QueryFilter, UpdateQuery } from 'mongoose';
import { oid } from '../lib/util';

interface FindOptions {
  sort?: Record<string, 1 | -1>;
  skip?: number;
  limit?: number;
  select?: string;
  session?: ClientSession;
}
type OrgId = string | ReturnType<typeof oid>;

/**
 * Data access for tenant-owned collections. The organization is a required argument on every
 * method and is applied last, so a caller-supplied filter cannot replace it.
 */
export class TenantRepository<T> {
  constructor(private readonly model: Model<T>) {}
  private scope(org: OrgId, filter: object = {}): QueryFilter<T> {
    return { ...filter, organizationId: oid(org) } as QueryFilter<T>;
  }
  find(org: OrgId, filter: object = {}, o: FindOptions = {}): Promise<HydratedDocument<T>[]> {
    return this.model
      .find(this.scope(org, filter), o.select, { session: o.session })
      .sort(o.sort ?? { _id: -1 })
      .skip(o.skip ?? 0)
      .limit(o.limit ?? 500)
      .exec() as Promise<HydratedDocument<T>[]>;
  }
  findOne(org: OrgId, filter: object, session?: ClientSession): Promise<HydratedDocument<T> | null> {
    return this.model.findOne(this.scope(org, filter), null, { session }).exec() as Promise<HydratedDocument<T> | null>;
  }
  findById(org: OrgId, id: string | ReturnType<typeof oid>, session?: ClientSession) {
    return this.findOne(org, { _id: oid(id) }, session);
  }
  count(org: OrgId, filter: object = {}): Promise<number> {
    return this.model.countDocuments(this.scope(org, filter)).exec();
  }
  async create(org: OrgId, data: object, session?: ClientSession): Promise<HydratedDocument<T>> {
    const [doc] = await this.model.create([{ ...data, organizationId: oid(org) } as never], { session });
    return doc as HydratedDocument<T>;
  }
  updateOne(
    org: OrgId,
    filter: object,
    update: UpdateQuery<T>,
    session?: ClientSession,
  ): Promise<HydratedDocument<T> | null> {
    return this.model
      .findOneAndUpdate(this.scope(org, filter), update, { session, returnDocument: 'after', runValidators: true })
      .exec() as Promise<HydratedDocument<T> | null>;
  }
  async updateMany(org: OrgId, filter: object, update: UpdateQuery<T>, session?: ClientSession): Promise<number> {
    return (await this.model.updateMany(this.scope(org, filter), update, { session }).exec()).modifiedCount;
  }
  async deleteOne(org: OrgId, filter: object): Promise<boolean> {
    return (await this.model.deleteOne(this.scope(org, filter)).exec()).deletedCount > 0;
  }
  aggregate<R>(org: OrgId, match: object, stages: PipelineStage[]): Promise<R[]> {
    return this.model
      .aggregate<R>([{ $match: this.scope(org, match) as Record<string, unknown> }, ...stages])
      .option({ maxTimeMS: 15_000 })
      .exec();
  }
}
