import type { CorpusContext, CorpusModule } from '../../corpus/server/hub/sdk.ts';
import { registerReadOnlyCapability } from '../access/read-only-capability.ts';
import { createCernereProjectClient } from '../cernere/create-client.ts';
import { getVantanUserProfile } from '../vantan-user/profile-client.ts';

export function registerProfileMcp(ctx: CorpusContext, client: Parameters<typeof getVantanUserProfile>[0]): void {
  registerReadOnlyCapability(ctx, {
    id: 'self', title: '自分のプロフィール', description: 'ログイン中の部員自身のプロフィール概要を取得します。',
    async read(_db, identity) {
      const { name, roleTitle, departmentName, nickname } = await getVantanUserProfile(client, identity.userId);
      return { profile: { name, roleTitle, departmentName, nickname } };
    },
  });
}

const profileModule: CorpusModule = {
  id: 'profile', title: 'プロフィール',
  setup: ctx => registerProfileMcp(ctx, createCernereProjectClient(ctx)),
};

export default profileModule;
