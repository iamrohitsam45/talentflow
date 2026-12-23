import type { PlatformSettings } from '@talentflow/validation';
import type { Deps } from '../deps';
import { PlatformSettingModel } from '../models';

export const DEFAULT_SETTINGS: PlatformSettings = {
  aiEnabled: true,
  aiDailyLimitPerOrg: 500,
  aiDailyLimitPerCandidate: 20,
  maxUploadMb: 10,
  orgCreationEnabled: true,
};
export class SettingsService {
  constructor(private readonly d: Deps) {}
  async get(): Promise<PlatformSettings> {
    const cached = await this.d.cache.get<PlatformSettings>('platform-settings');
    if (cached) return cached;
    const doc = await PlatformSettingModel.findOne({ key: 'platform' }).lean();
    const value = { ...DEFAULT_SETTINGS, ...(doc?.value as Partial<PlatformSettings> | undefined) };
    await this.d.cache.set('platform-settings', value, 30);
    return value;
  }
  async update(value: PlatformSettings): Promise<PlatformSettings> {
    await PlatformSettingModel.updateOne({ key: 'platform' }, { $set: { value } }, { upsert: true });
    await this.d.cache.set('platform-settings', value, 30);
    return value;
  }
}
