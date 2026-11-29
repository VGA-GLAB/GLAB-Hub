# チーム制作の入口

- 仕様 ID `SPEC-GLAB-TEAM-PRODUCTION-001`
- Actio `actio:cdda5ba3-e1e7-4e4a-97d3-636d07f33ec8`

GLab-Hub のチーム欄から、チームごとのゲーム画面と制作ツールに移動できるようにする。チーム制作の設定がある有効なプロジェクトを、Cernere でログインした当該プロジェクトのメンバーと GLab 管理者に表示する。所属は projects の既存メンバー台帳で確認する。入口一覧とゲーム状態の API はリクエストごとに認可し、キャッシュを禁止する。

## 入口の設定

- 管理者は GLab サービスの `GLAB_TEAM_PRODUCTION_ENTRIES` に JSON 配列を設定する。各要素の `projectRepo` は projects 台帳の GitHub リポジトリ URL と一致させる。大文字小文字、末尾スラッシュ、末尾の `.git` の違いを吸収する。同じリポジトリを指すプロジェクトが複数ある場合は表示を保留する。
- `praeforma` は Praeforma のチーム企画画面、`actio` は Actio のスプリントまたはタスクボード、`notion` は Notion のタスクボード、`discord` は Discord のカテゴリ URL を保持する。各リンク先での認可は各サービスが行う。未設定項目は表示しない。
- `appId` は Odeum ランナーの `apps.json` にあるアプリ ID。サイト管理者は `GLAB_TEAM_PRODUCTION_RUNNER_ORIGIN` にランナーの HTTPS オリジン（同一ホストなら loopback HTTP も可）、`GLAB_TEAM_PRODUCTION_RUNNER_PROJECT_KEY` に Cernere の登録済み委譲先キーを設定する。オリジンは Odeum 所有の Excubitor catalog とサイトの構成から確認する。ツール URL と ID のみを設定し、認証情報は含めない。
- 設定既定値の Clicker-A / Clicker-B は Excubitor catalog の GLab 定義を参照する。運用の設定を変更したら、次回の GLab デプロイ時に適用される。

## ゲーム画面の状態

ランナーの `/api/health` で到達性を確認し、アプリ詳細の取得には Corpus のリクエスト単位の Cernere 委譲を使用する。確認はパネルを開いたときに限る。転送先は管理者が設定したオリジンに固定し、リダイレクトは拒否する。アプリ ID はパス、委譲資格情報は認証ヘッダーで送る。

ゲーム画面は設定不足、ランナー不達、認証連携不可、認可済み応答でのアプリ未登録、ビルド未確認を、それぞれ理由付きの「準備中」と表示する。ランナーのライフサイクルが `built` または `running` のときも配信可否とは区別する。

現行ランナーはアプリ API に従来の Bearer を要求し、ブラウザの WebSocket はトークンを URL クエリに載せる。安全な実利用には、ランナー側で Corpus の委譲を受理し、チームとアプリに制限されたブラウザ用の認証・接続経路を用意する必要がある。その経路を利用できるまでは、ゲーム画面への遷移を提供せず「準備中」と表示する。

## Windows 拠点への配置手順

1. 拠点管理者の承認後、[クリックゲーム用 apps.json の雛形](odeum-runner-clicker.apps.example.json) を取得する。対象 Windows 機で実際の Unity Editor、プロジェクト、ビルドのパスを確認し、雛形のパスを置き換える。
2. 両プロジェクトの現行 Unity Product Name は `Foundation`。ビルド用のチェックアウトでそれぞれ `Clicker-A`、`Clicker-B` に設定し、生成される実行ファイル名と実際のウィンドウタイトルを雛形の `run.cmd`、`capture.windowTitle` と照合する。二つのウィンドウに同じタイトルを使うと、ランナーはチームを取り違える可能性がある。
3. `CUSTOS_APPS_FILE` の現行ファイルをバックアップし、`apps` に二つの項目を追記する。既存のアプリは保持し、ID の重複がないことを確認する。運用側の変更手順で適用する。
4. 承認された実機検証で各ビルドの成功、別々のウィンドウの捕捉、メンバー制限、ブラウザの映像と入力を確認する。実機ビルド・配信・遠隔プレイ・HTTPS 公開は本変更では未検証。
