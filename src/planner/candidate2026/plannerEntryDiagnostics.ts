import type { AuthorityInventory } from '../attempts/persistence/authorityInventory';

/** Public diagnostics contain fixed codes only, never browser or saved-data values. */
const reasonMessages = {
  PLANNER_DISABLED: 'この配信では履修プランナーが有効になっていません。',
  PLANNER_CONFIGURATION: 'プランナーの配信設定を確認できません。',
  PLANNER_EDIT_OFF: 'この版では編集の開始が停止されています。',
  SECURE_CONTEXT_REQUIRED: '安全な接続として確認できません。正規のHTTPSの入口から開いてください。',
  FRAME_TOP_LEVEL: 'プランナー専用画面を直接開いています。法政通信メディアの入口から開いてください。',
  FRAME_NESTED: '画面が別のページの中に重ねて表示されています。正規の入口をブラウザで開いてください。',
  FRAME_ORIGIN: 'プランナー専用画面の配信先が一致しません。',
  FRAME_PATH: 'プランナー専用画面のページが一致しません。',
  FRAME_PARENT_UNVERIFIED: '正規の親ページから表示されたことを確認できません。',
  DOCUMENT_UNEXPECTED: 'この画面の開き方を確認できません。正規の入口から開いてください。',
  WEB_LOCKS_UNAVAILABLE: 'このブラウザでは、複数の画面による保存の競合を防ぐ機能を利用できません。',
  SERVICE_WORKER_UNAVAILABLE: 'このブラウザでは、ページの配信状態を確認する機能を利用できません。',
  SERVICE_WORKER_CONTROLLED: 'この画面は、ブラウザに登録された別の配信処理の管理下にあります。',
  SERVICE_WORKER_LIST_UNAVAILABLE: 'ブラウザに登録された配信処理の一覧を確認できません。',
  SERVICE_WORKER_REGISTERED: 'ブラウザに別の配信処理が登録されているため、保存を開始できません。',
  LEGACY_DATABASE_PRESENT: '別の保存方式の保存領域が見つかったため、保存を開始できません。保存データを削除せず、このコードをお知らせください。',
  DATABASE_UNAVAILABLE: 'このブラウザでは、旧保存方式の有無を確認する機能を利用できません。',
  DATABASE_LIST_UNAVAILABLE: 'このブラウザでは、旧保存方式の有無を調べる一覧機能を利用できません。',
  DATABASE_LIST_FAILED: '旧保存方式の有無を調べる一覧の取得に失敗しました。',
  DATABASE_LIST_INCOMPLETE: '旧保存方式の有無を調べる一覧を完全には確認できませんでした。',
  ENVIRONMENT_UNVERIFIED: 'このブラウザで保存を開始するための確認を完了できませんでした。',
} as const;

export type PlannerEntryReason = keyof typeof reasonMessages;
export type PlannerEntryDecision = { canOpen: true } | { canOpen: false; reason: PlannerEntryReason };

export const plannerEntryReasonMessage = (reason: PlannerEntryReason) => reasonMessages[reason];

export class PlannerEntryFailure extends Error {
  constructor(readonly reason: PlannerEntryReason, message: string = reasonMessages[reason]) {
    super(message);
    this.name = 'PlannerEntryFailure';
  }
}

export function plannerEntryReasonFromError(error: unknown): PlannerEntryReason {
  return error instanceof PlannerEntryFailure && Object.prototype.hasOwnProperty.call(reasonMessages, error.reason)
    ? error.reason : 'ENVIRONMENT_UNVERIFIED';
}

/** The same predicates used by the embedded-document gate, in the same order. */
export function embeddedWindowFailure(context: {
  secure: boolean;
  topLevel: boolean;
  directChild: boolean;
  originMatches: boolean;
  pathMatches: boolean;
  parentReferrerMatches: boolean;
}): PlannerEntryReason | null {
  if (!context.secure) return 'SECURE_CONTEXT_REQUIRED';
  if (context.topLevel) return 'FRAME_TOP_LEVEL';
  if (!context.directChild) return 'FRAME_NESTED';
  if (!context.originMatches) return 'FRAME_ORIGIN';
  if (!context.pathMatches) return 'FRAME_PATH';
  if (!context.parentReferrerMatches) return 'FRAME_PARENT_UNVERIFIED';
  return null;
}

export function authorityInventoryFailure(inventory: AuthorityInventory): PlannerEntryReason | null {
  if (inventory.status === 'ABSENT') return null;
  if (inventory.status === 'PRESENT') return 'LEGACY_DATABASE_PRESENT';
  switch (inventory.reason) {
    case 'no_window':
    case 'opaque_origin': return 'DOCUMENT_UNEXPECTED';
    case 'factory_unavailable': return 'DATABASE_UNAVAILABLE';
    case 'api_unavailable': return 'DATABASE_LIST_UNAVAILABLE';
    case 'inventory_failed': return 'DATABASE_LIST_FAILED';
    case 'incomplete_inventory': return 'DATABASE_LIST_INCOMPLETE';
  }
}

/** No storage access or permission request is performed by this entry coordinator. */
export async function inspectEmbeddedWorkspace({ documentFailure, locksAvailable, checkEnvironment }: {
  documentFailure: () => PlannerEntryReason | null;
  locksAvailable: () => boolean;
  checkEnvironment: () => Promise<void>;
}): Promise<PlannerEntryDecision> {
  try {
    const before = documentFailure();
    if (before !== null) return { canOpen: false, reason: before };
    if (!locksAvailable()) return { canOpen: false, reason: 'WEB_LOCKS_UNAVAILABLE' };
    await checkEnvironment();
    const after = documentFailure();
    return after === null ? { canOpen: true } : { canOpen: false, reason: after };
  } catch (error) {
    return { canOpen: false, reason: plannerEntryReasonFromError(error) };
  }
}
