import { apiJson } from '../../corpus/public/src/api.ts';
import type { TeamGameReadiness } from '../../plugins/projects/team-game-status.ts';
import { el } from './dom.ts';

const LINKS = [
  ['praeforma', '企画・仕様（Praeforma）'],
  ['actio', 'タスク（Actio）'],
  ['notion', 'タスク（Notion）'],
  ['github', 'GitHub リポジトリ'],
  ['discord', 'Discord カテゴリ'],
] as const;
type LinkKey = typeof LINKS[number][0];
interface ProductionTeam {
  id: string;
  name: string;
  links: Partial<Record<LinkKey, string>>;
}

const reasons: Record<TeamGameReadiness['reason'], string> = {
  not_configured: 'Odeum ランナーまたはアプリが未設定',
  runner_unreachable: 'Odeum ランナーに接続できません',
  auth_unavailable: 'Odeum ランナーとの認証連携が未設定または利用できません',
  app_unregistered: 'Odeum ランナーにアプリが未登録',
  status_unavailable: 'Odeum ランナーから状態を取得できません',
  build_unconfirmed: 'ゲームのビルドを確認できません',
  handoff_unavailable: 'Odeum ランナーへの認証付き接続が未対応',
};

export async function loadProductionTeams(): Promise<ProductionTeam[]> {
  return (await apiJson<{ teams: ProductionTeam[] }>('/api/x/projects/team-production')).teams;
}

/** @implements SPEC-GLAB-TEAM-PRODUCTION-001 */
export function renderTeamProduction(main: HTMLElement, teams: readonly ProductionTeam[]): void {
  main.replaceChildren(el('h1', undefined, 'チーム制作'));
  if (!teams.length) main.append(el('p', 'muted', '表示できるチームはありません。'));
  for (const team of teams) {
    const section = el('section');
    const gameStatus = el('dd', 'muted', '確認中…');
    gameStatus.setAttribute('role', 'status');
    const entries = el('dl');
    entries.append(el('dt', undefined, 'ゲーム画面（Odeum）'), gameStatus);
    for (const [key, label] of LINKS) {
      const href = team.links[key];
      if (!href) continue;
      const link = el('a', undefined, label);
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const item = el('dd');
      item.append(link);
      entries.append(item);
    }
    section.append(el('h2', undefined, team.name), entries);
    main.append(section);
    void apiJson<{ game: TeamGameReadiness }>(`/api/x/projects/team-production/${encodeURIComponent(team.id)}/game`)
      .then(({ game }) => { gameStatus.textContent = `準備中（${reasons[game.reason]}）`; })
      .catch(() => { gameStatus.textContent = '準備中（状態を確認できません）'; });
  }
}
