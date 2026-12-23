import { verifyWebhook } from '@clerk/backend/webhooks';
import { roleFromClerk } from '../adapters/identity';
import type { Deps } from '../deps';
import { BadRequestError, isDuplicateKeyError } from '../lib/errors';
import { InvitationModel, MembershipModel, OrganizationModel, UserModel, WebhookEventModel } from '../models';
import type { OrganizationService } from './organization.service';
import type { UserService } from './user.service';

type ClerkEvent = Awaited<ReturnType<typeof verifyWebhook>>;
const STUCK_MS = 60_000;

export class WebhookService {
  constructor(
    private readonly d: Deps,
    private readonly users: UserService,
    private readonly organizations: OrganizationService,
  ) {}

  /**
   * The signature check covers the raw body and rejects timestamps more than five minutes old, which
   * stops replays. The unique event id stops duplicates inside that window. Failures return an error
   * so Clerk redelivers, and a failed or abandoned event may be claimed again.
   */
  async handleClerk(headers: Record<string, string>, rawBody: string): Promise<{ status: 'processed' | 'duplicate' }> {
    if (!this.d.env.CLERK_WEBHOOK_SECRET) throw new BadRequestError('Webhooks are not configured');
    let event: ClerkEvent;
    try {
      event = await verifyWebhook(new Request('https://webhook.local/', { method: 'POST', headers, body: rawBody }), {
        signingSecret: this.d.env.CLERK_WEBHOOK_SECRET,
      });
    } catch {
      throw new BadRequestError('Invalid webhook signature', undefined, 'INVALID_SIGNATURE');
    }
    const eventId = headers['svix-id']!;
    if (!(await this.claim(eventId, event.type))) return { status: 'duplicate' };
    try {
      await this.apply(event);
      await WebhookEventModel.updateOne({ eventId }, { $set: { status: 'processed', processedAt: new Date() } });
      return { status: 'processed' };
    } catch (e) {
      await WebhookEventModel.updateOne(
        { eventId },
        { $set: { status: 'failed', error: (e as Error).message.slice(0, 300) } },
      );
      throw e;
    }
  }
  private async claim(eventId: string, type: string): Promise<boolean> {
    try {
      await WebhookEventModel.create({ eventId, type });
      return true;
    } catch (e) {
      if (!isDuplicateKeyError(e)) throw e;
      const retried = await WebhookEventModel.findOneAndUpdate(
        {
          eventId,
          $or: [{ status: 'failed' }, { status: 'processing', updatedAt: { $lt: new Date(Date.now() - STUCK_MS) } }],
        },
        { $set: { status: 'processing' }, $inc: { attempts: 1 } },
      );
      return retried !== null;
    }
  }

  private async apply(event: ClerkEvent): Promise<void> {
    switch (event.type) {
      case 'user.created':
      case 'user.updated': {
        const u = event.data;
        const email = u.email_addresses.find((e) => e.id === u.primary_email_address_id) ?? u.email_addresses[0];
        if (!email) return;
        await this.users.syncUser({
          externalId: u.id,
          email: email.email_address.toLowerCase(),
          name: [u.first_name, u.last_name].filter(Boolean).join(' '),
          imageUrl: u.image_url,
          platformAdmin: u.public_metadata?.platformRole === 'platform_admin',
          updatedAt: u.updated_at,
        });
        return;
      }
      case 'user.deleted': {
        const user = event.data.id ? await UserModel.findOne({ externalId: event.data.id }) : null;
        if (user) await this.users.erase(String(user._id), { deleteIdentity: false });
        return;
      }
      case 'organization.created':
      case 'organization.updated':
        await this.organizations.syncOrganization({
          externalId: event.data.id,
          name: event.data.name,
          slug: event.data.slug,
          updatedAt: event.data.updated_at,
        });
        return;
      case 'organization.deleted':
        await OrganizationModel.updateOne({ externalId: event.data.id }, { $set: { status: 'suspended' } });
        return;
      case 'organizationMembership.created':
      case 'organizationMembership.updated': {
        const m = event.data;
        const external = await this.d.identity.getUser(m.public_user_data.user_id).catch(() => null);
        const user = external
          ? await this.users.syncUser(external)
          : await UserModel.findOne({ externalId: m.public_user_data.user_id });
        if (!user) throw new Error('The member has not been synchronized yet');
        await this.organizations.syncMembership(String(user._id), {
          externalId: m.id,
          orgExternalId: m.organization.id,
          orgName: m.organization.name,
          orgSlug: m.organization.slug ?? m.organization.id,
          role: roleFromClerk(m.role),
          updatedAt: m.updated_at,
        });
        return;
      }
      case 'organizationMembership.deleted':
        await MembershipModel.updateOne({ externalId: event.data.id }, { $set: { status: 'removed' } });
        return;
      case 'organizationInvitation.accepted':
        await InvitationModel.updateOne({ externalId: event.data.id }, { $set: { status: 'accepted' } });
        return;
      case 'organizationInvitation.revoked':
        await InvitationModel.updateOne({ externalId: event.data.id }, { $set: { status: 'revoked' } });
        return;
      default:
        return;
    }
  }
}
