# GLAB MCP コネクタの読み取り権限

Actio `actio:885dea52-baa5-49c4-85aa-09f46a4f90b0`

## 管理

利用承認パネルからコネクタ ID、表示名、備考、有効状態、ドメイン別読み取り権限を管理する。初期状態では承認済み部員でも MCP から取得できるデータはない。

- `GET /api/x/access/mcp-connectors` はコネクタ設定と権限キーのカタログを返す。
- `PUT /api/x/access/mcp-connectors/:connectorId` は `displayName`、`isActive`、任意の `notes`、`permissions` を受け取る。コネクタを新規作成または更新し、権限一式を同じトランザクションで置き換える。省略した権限キーは無効になる。
- いずれも現在承認済みの GLAB 管理者に限定する。PUT は UTF-8 の JSON を 16 KiB まで受理する。未知の権限キーは `400`、上限超過は `413` を返す。
- コネクタ定義と権限はそれぞれ `glab_mcp_connectors` と `glab_mcp_connector_permissions` に保存する。更新者は認証済み主体から設定し、時刻は UTC で保存する。

## コネクタ認可

一覧と呼び出しの両方でカタログを使う。認証情報のコネクタ ID に対して現在の定義を読み、有効なコネクタに許可された読み取り権限だけを通す。ID がないサービスセッションは `default` を参照する。OAuth トークンでは Cernere が検証した `permissions` に同じキーが必要。全ユーザーについて、GLAB の現在の承認行が `approved` の場合だけ通す。未登録、停止済み、権限未設定のコネクタは拒否する。

| MCP ツール | 権限キー | 取得範囲 |
| --- | --- | --- |
| `dashboard__summary` | `mcp:dashboard:read` | 本人の承認状態、GLAB ロール、活動件数 |
| `events__list` | `mcp:events:read` | 本人が現時点の対象ロールで閲覧できる今後のイベント |
| `attendance__own_history` | `mcp:attendance:read` | 本人の直近 30 日の出席履歴 |
| `projects__list` | `mcp:projects:read` | 活動中のプロジェクトの ID、名称、状態 |
| `projects__detail` | `mcp:projects:read` | `projectId` で指定した活動中のプロジェクト。説明とリポジトリ URL は現在の所属メンバーに限定 |
| `forum__threads_list` | `mcp:forum:read` | 本人の現在のロールで閲覧できるスレッド |
| `consult__list` | `mcp:consult:read` | 承認済み部員向けの相談一覧 |
| `quests__published_list` | `mcp:quests:read` | 公開済みクエスト |
| `quests__own_list` | `mcp:quests:read` | 本人が所有するクエスト |
| `profile__self` | `mcp:profile:read` | 本人の氏名、役職、所属、ニックネーム |

各処理は認証済み主体からユーザー ID を取得し、呼び出し時に GLAB 承認と対象行の ACL を確認する。全ツールが `readOnly: true` を宣言する。出席ツールは写真の参照や GPS 詳細を返さない。イベントとフォーラムは通常の GLAB API と同じ対象ロール規則を使う。

## Corpus 接続

`server.ts` は `startCorpus` に `mcpPolicy: glabMcpPolicy` を渡す。Corpus は `/mcp` の認証を担当し、OAuth トークンを Cernere に照会して MCP 認証コンテキストを生成する。未認証の要求には `401` と `WWW-Authenticate` を返す。GLAB はツール一覧と呼び出しにコネクタ認可を適用する。汎用 HTTP capability 経路は引き続き閉じる。
