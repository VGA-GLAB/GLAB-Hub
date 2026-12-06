import type { CorpusModule } from '../../corpus/server/hub/sdk.ts';
import { ensureSchema } from '../data.ts';
import { createQuestRoutes } from './routes.ts';
import { registerReadOnlyCapability } from '../access/read-only-capability.ts';
import { listOwnQuests, listPublicQuests } from './store.ts';

const module: CorpusModule = {
  id:'quests', title:'クエストボード', icon:'📜',
  setup(ctx) {
    ensureSchema(ctx.db);
    ctx.registerRoute(createQuestRoutes(ctx.db));
    registerReadOnlyCapability(ctx, {
      id: 'published_list', title: '公開クエスト', description: '公開済みのクエストを取得します。',
      read: db => ({ quests: listPublicQuests(db) }),
    });
    registerReadOnlyCapability(ctx, {
      id: 'own_list', title: '自分のクエスト', description: 'ログイン中の部員自身のクエストを取得します。',
      read: (db, identity) => ({ quests: listOwnQuests(db, identity.userId) }),
    });
    ctx.registerPanel({ title:'クエストボード', icon:'📜' });
  },
};
export default module;
