import { plannerEntryReasonMessage, type PlannerEntryReason } from '../../../planner/candidate2026/plannerEntryDiagnostics';

export default function PlannerEntryHold({ reason }: { reason: PlannerEntryReason }) {
  return <section role="status" data-planner-entry-reason={reason} className="m-4 max-w-2xl space-y-3 border border-amber-300 bg-amber-50 p-4 text-sm text-slate-900">
    <h1 className="text-lg font-semibold">プランナーを開始できませんでした</h1>
    <p>この配信先の編集資格を確認できないため、履修プランナーの保存領域は開きません。</p>
    <p>{plannerEntryReasonMessage(reason)}</p>
    <p>画面の確認に通らず停止しています。初回利用の同意を求める表示ではありません。</p>
    <p>LINEなどのアプリ内で開いている場合は、アプリのメニューからSafariまたはChromeで次の入口を開いてください。</p>
    <p><a href="https://hosei-tsukyo-media.com/planner" target="_top" className="break-all font-medium underline">https://hosei-tsukyo-media.com/planner</a></p>
    <p>問い合わせる場合は、この確認コードをお知らせください。</p>
    <p className="break-all">確認コード: <code>{reason}</code></p>
  </section>;
}
