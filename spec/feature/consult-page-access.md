# Consult ページ参加申請

## SPEC-GLAB-CONSULT-PAGE-001

Consult と遊びの相談のページは claude.ai のページで、開いた人自身の Claude アカウントで動く。
共有は招待制で、運営者が claude.ai の共有画面から「参加者」として招待する。GLAB はその招待の
受付だけを持ち、claude.ai 側の共有設定を変えない。

- 申請できるのは Cernere ログイン済みで GLAB の利用承認を受けた部員だけ。行は検証済みの
  Cr service subject をキーに 1 人 1 行 (`glab_consult_page_request`)。
- 保存するのは招待先の Claude アカウントのメール、ひとこと (500 字まで)、状態と時刻だけ。
  名前は保存しない (管理者画面の表示時に Cernere の glab profile から読む)。
- 状態は pending (招待待ち) / invited (招待した) / declined (見送り) / withdrawn (取り下げ)。
  招待待ちの間の修正は通知し直さない。招待済み・見送り・取り下げ済みからの申請し直しは新しい
  申請として pending に戻す。申請し直しは前回の申請から 60 秒空ける (429)。
- 取り下げは pending だけ。未通知ならその通知は送らない (skipped)。
- 管理者の記録は requested_at を版として照合し、申請し直し後の申請を古い画面から決めない (409)。
  取り下げ済みは決められない。invited は「claude.ai で招待した」という記録で、招待そのものではない。
- Discord 通知は利用承認と同じチャンネルと個人メンションを使い、allowedMentions をその個人に限る。
  本文はメール・名前・ひとことを含まず、公開 GLab URL だけを載せる。送信前に pending → sending を
  永続化し、成功時に message id を残す。送れたか不明なものは sending のまま残し自動再送しない。
  記録は通知の成否に依存しない。
- API 応答は `cache-control: private, no-store`。

本番への反映 (デプロイと Bot の再起動) は運営者が確かめてから行う。
