import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { Ref } from 'react';
import type { AuthorityView, BackupShareKind, SameOriginAuthority } from '../../../planner/candidate2026/sameOriginAuthority';

type Receipt = Awaited<ReturnType<SameOriginAuthority['prepareRestore']>>;
type Comparison = Readonly<{ receipt: Receipt; revision: number }>;

// Only checks that have entered the authority are serialized, including across a panel remount.
// An abandoned file read never holds the authority or delays a new receipt.
const pendingAuthorityChecks = new WeakMap<SameOriginAuthority, Promise<void>>();

const shareFiles = {
  authority: ['新版の通常バックアップ', 'hosei-planner-2026-backup.json'],
  'authority-original': ['新版の保存原文（保護用）', 'hosei-planner-2026-original.json'],
  legacy: ['旧版の通常バックアップ', 'hosei-planner-legacy-backup.json'],
  'legacy-originals': ['旧保存と退避の原文（保護用）', 'hosei-planner-legacy-originals.json'],
  'restore-protection': ['対象原文の保護ファイル', 'hosei-planner-before-restore.json'],
} as const satisfies Record<BackupShareKind, readonly [string, string]>;

type GradeDraft = Readonly<{ revision: number; present: boolean }>;

type Props = { authority: SameOriginAuthority; disabled: boolean;
  gradeDraft: GradeDraft; readGradeDraft: () => GradeDraft;
  onRestored: (next: AuthorityView) => void; onBusyChange: (busy: boolean) => void };

function download(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type PreparedShare = Omit<Awaited<ReturnType<SameOriginAuthority['prepareBackupShare']>>, 'text'> & { file: File };
type GeneralShareKind = Exclude<BackupShareKind, 'restore-protection'>;
const expertKinds = ['authority-original', 'legacy', 'legacy-originals'] as const satisfies readonly GeneralShareKind[];
const action = 'planner-button min-w-0 rounded-md border border-slate-300 px-3 py-2 text-left text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50';
const primary = `${action} planner-button--navy`;
const help = 'text-sm leading-relaxed text-slate-700';
const panel = 'min-w-0 space-y-3 rounded-lg border border-slate-200 p-3 sm:p-4';
const steps = ['復元元', '変更内容', '保護ファイル', 'ファイル照合', '同意・確定'];
const shareExpiredMessage = '共有用ファイルの準備が無効になりました。もう一度準備してください。';
const shareUnsupportedMessage = 'このブラウザーではこのファイルを共有できません。ダウンロードをお試しください。';

function FilePicker({ label, filename, inputRef, disabled, onSelect }: {
  label: string; filename?: string; inputRef?: Ref<HTMLInputElement>;
  disabled: boolean; onSelect: (file: File) => void;
}) {
  const labelId = useId();
  const filenameId = useId();
  return <div className="min-w-0 space-y-1">
    <label className="block w-fit max-w-full text-sm font-medium">
      <span id={labelId}>{label}</span>
      <span className="mt-1 block">
        <input ref={inputRef} className="peer sr-only" type="file" accept=".json,application/json"
          aria-labelledby={labelId} aria-describedby={filenameId} disabled={disabled} onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) onSelect(file);
          }} />
        <span aria-hidden="true" className={`${action} inline-block cursor-pointer peer-disabled:cursor-not-allowed peer-disabled:opacity-50 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-blue-600`}>
          ファイルを選ぶ
        </span>
      </span>
    </label>
    <p id={filenameId} className="break-all text-sm text-slate-700">{filename ? `選択中：${filename}` : 'ファイル未選択'}</p>
  </div>;
}

function BackupFileShare({ authority, kind, receipt, gradeDraft, readGradeDraft, busy, acquireShare, releaseShare }: {
  authority: SameOriginAuthority; kind: BackupShareKind; receipt: Receipt | null;
  gradeDraft: GradeDraft; readGradeDraft: () => GradeDraft;
  busy: boolean; acquireShare: () => boolean; releaseShare: () => void;
}) {
  const [prepared, setPrepared] = useState<PreparedShare | null>(null);
  const [status, setStatus] = useState('');
  const active = useRef(0);
  useLayoutEffect(() => {
    const revision = active;
    return () => { ++revision.current; };
  }, [authority]);

  useEffect(() => {
    if (!prepared?.expiresAt) return;
    const timer = setTimeout(() => {
      setPrepared(null);
      setStatus(shareExpiredMessage);
    }, Math.max(0, prepared.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [prepared]);

  const draftMatches = () => {
    const draft = readGradeDraft();
    return draft.revision === gradeDraft.revision && draft.present === gradeDraft.present;
  };

  async function prepareShare() {
    if (busy) return;
    setPrepared(null);
    if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
      setStatus(shareUnsupportedMessage);
      return;
    }
    if (!acquireShare()) return;
    const revision = ++active.current;
    setStatus('');
    try {
      const { text, ...guard } = await authority.prepareBackupShare(kind, receipt);
      if (revision !== active.current || !draftMatches()) return;
      setPrepared({ ...guard, file: new File([text], shareFiles[kind][1], { type: 'application/json' }) });
      setStatus('共有するファイルを準備しました。');
    } catch (problem) {
      if (revision === active.current) setStatus(problem instanceof Error ? problem.message : shareExpiredMessage);
    } finally {
      releaseShare();
    }
  }

  async function sharePrepared() {
    if (!prepared || busy) return;
    const revision = active.current;
    const assertCurrent = () => {
      if (revision !== active.current || !draftMatches()) throw new Error(shareExpiredMessage);
      prepared.assertCurrent();
    };
    try { assertCurrent(); }
    catch { setPrepared(null); setStatus(shareExpiredMessage); return; }

    if (!acquireShare()) return;
    try {
      const data = { files: [prepared.file] };
      if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function' || !navigator.canShare(data)) {
        setStatus(shareUnsupportedMessage);
        return;
      }
      // Invoke from this click, before awaiting anything.
      await navigator.share(data);
      try { assertCurrent(); prepared.complete(); }
      catch {
        if (revision === active.current) { setPrepared(null); setStatus(shareExpiredMessage); }
        return;
      }
      setStatus('共有操作が終了しました。保存先を確認してください。');
    } catch (problem) {
      if (revision === active.current) {
        setStatus(problem instanceof DOMException && problem.name === 'AbortError'
          ? '共有は完了しませんでした。もう一度共有できます。'
          : '共有メニューにファイルを渡せませんでした。再試行するか、ダウンロードをお試しください。');
      }
    } finally {
      releaseShare();
    }
  }

  return <div className="min-w-0 space-y-2">
    <p className={help}>「共有用ファイルを準備」→「共有メニューを開く」の順に進み、「ファイルに保存」などで端末内に保存してください。ファイルは暗号化されていません。</p>
    <div className="flex flex-wrap gap-2">
      <button className={action} type="button" disabled={busy} onClick={() => void prepareShare()}>共有用ファイルを準備</button>
      <button className={action} type="button" disabled={!prepared || busy} onClick={event => {
        if (event.nativeEvent.isTrusted) void sharePrepared();
      }}>共有メニューを開く</button>
    </div>
    <p role="status" className={help}>{status}</p>
  </div>;
}

const restoreExpiredMessage = '復元の受付期限が切れました。復元元のバックアップを選び直してください。';
const draftHoldMessage = '成績取込の下書きが変わったため、復元の同意を取り消しました。入力とプレビューは残っています。';

export default function SameOriginBackupPanel({ authority, disabled, gradeDraft, readGradeDraft, onRestored, onBusyChange }: Props) {
  const restoreId = useId();
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [expertOpen, setExpertOpen] = useState(false);
  const [expertKind, setExpertKind] = useState<(typeof expertKinds)[number]>('legacy');
  const [inputName, setInputName] = useState('');
  const [openedReceipt, setReceipt] = useState<{ authority: SameOriginAuthority; token: Receipt } | null>(null);
  const receipt = openedReceipt?.authority === authority ? openedReceipt.token : null;
  const [reviewed, setReviewed] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [source, setSource] = useState<File | null>(null);
  const [protection, setProtection] = useState<File | null>(null);
  const [verifiedAt, setVerifiedAt] = useState<number | null>(null);
  const [confirmedAt, setConfirmedAt] = useState<number | null>(null);
  const [comparisonError, setComparisonError] = useState('');
  const [checking, setChecking] = useState(false);
  const activeComparison = useRef<Comparison | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [exportError, setExportError] = useState('');
  const [resultMessage, setResultMessage] = useState('');
  const operation = useRef(0);
  const activeReceipt = useRef<Receipt | null>(null);
  const restoring = useRef(false);
  const [shareRevision, setShareRevision] = useState(0);
  const [sharing, setSharing] = useState(false);
  const shareInFlight = useRef(false);
  const restoreTrigger = useRef<HTMLButtonElement>(null);
  const firstFile = useRef<HTMLInputElement>(null);
  const stepHeading = useRef<HTMLLegendElement>(null);
  const verified = verifiedAt === gradeDraft.revision;
  const confirmed = verified && !gradeDraft.present && confirmedAt === gradeDraft.revision;
  const invalidateShare = useCallback(() => setShareRevision(revision => revision + 1), []);
  const shareKey = `${shareRevision}:${gradeDraft.revision}:${gradeDraft.present}`;
  const activeStep = !receipt ? 0 : !reviewed ? 1 : !selecting ? 2 : !verified ? 3 : 4;

  useLayoutEffect(() => {
    const version = operation;
    const active = activeReceipt;
    const comparison = activeComparison;
    return () => {
      ++version.current;
      active.current = null;
      comparison.current = null;
      authority.cancelRestore();
    };
  }, [authority]);
  useEffect(() => {
    if (restoreOpen) firstFile.current?.focus();
  }, [restoreOpen]);
  useEffect(() => {
    if (activeStep > 0) stepHeading.current?.focus();
  }, [activeStep]);

  const shareProps = {
    authority, gradeDraft, readGradeDraft, busy: sharing,
    acquireShare: () => {
      if (shareInFlight.current) return false;
      shareInFlight.current = true; setSharing(true);
      return true;
    },
    releaseShare: () => { shareInFlight.current = false; setSharing(false); },
  };

  const resetComparison = useCallback(() => {
    activeComparison.current = null;
    setChecking(false);
    invalidateShare();
    setVerifiedAt(null); setConfirmedAt(null); setComparisonError('');
  }, [invalidateShare]);
  const cancel = useCallback(() => {
    ++operation.current; activeReceipt.current = null; authority.cancelRestore();
    resetComparison();
    setReceipt(null); setReviewed(false); setSelecting(false);
    setSource(null); setProtection(null); setInputName(''); setReading(false); setError('');
  }, [authority, resetComparison]);

  const receiptUnavailable = useCallback((token: Receipt) => {
    if (activeReceipt.current !== token) return true;
    if (Date.now() < token.expiresAt) return false;
    // An in-flight commit reports its own result. Invalidation here could hide a successful write.
    if (!restoring.current) {
      cancel();
      setError(restoreExpiredMessage);
    }
    return true;
  }, [cancel]);

  useEffect(() => {
    if (!receipt) return;
    let timer: ReturnType<typeof setTimeout>;
    const checkDeadline = () => {
      clearTimeout(timer);
      if (!receiptUnavailable(receipt)) {
        timer = setTimeout(checkDeadline, Math.max(1, receipt.expiresAt - Date.now()));
      }
    };
    checkDeadline();
    window.addEventListener('focus', checkDeadline);
    window.addEventListener('pageshow', checkDeadline);
    document.addEventListener('visibilitychange', checkDeadline);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', checkDeadline);
      window.removeEventListener('pageshow', checkDeadline);
      document.removeEventListener('visibilitychange', checkDeadline);
    };
  }, [receipt, receiptUnavailable]);
  function closeRestore() {
    cancel();
    setRestoreOpen(false);
    setExpertOpen(false);
    restoreTrigger.current?.focus();
  }
  async function runExport(action: () => Promise<void> | void) {
    setExportError('');
    try { await action(); }
    catch (problem) { setExportError(problem instanceof Error ? problem.message : '保存を保留しました。'); }
  }
  async function prepare(file: File) {
    cancel(); setExpertOpen(false); setResultMessage(''); setInputName(file.name);
    const revision = operation.current;
    setReading(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (revision !== operation.current) return;
      await pendingAuthorityChecks.get(authority);
      if (revision !== operation.current) return;
      const next = await authority.prepareRestore(bytes);
      if (revision === operation.current) {
        activeReceipt.current = next;
        if (!receiptUnavailable(next)) setReceipt({ authority, token: next });
      }
    } catch (problem) {
      if (revision === operation.current) setError(problem instanceof Error ? problem.message : '復元元を読み込めませんでした。');
    } finally {
      if (revision === operation.current) setReading(false);
    }
  }
  function changeSelection(setFile: (file: File | null) => void, file: File | null) {
    if (!receipt || receiptUnavailable(receipt)) return;
    ++operation.current;
    resetComparison();
    setError('');
    setFile(file);
  }
  async function compare() {
    if (!receipt || receiptUnavailable(receipt) || !source || !protection || activeComparison.current || restoring.current) return;
    resetComparison(); setError('');
    const comparison = { receipt, revision: ++operation.current };
    const draftRevision = readGradeDraft().revision;
    activeComparison.current = comparison;
    setChecking(true);
    const isCurrent = () => activeComparison.current === comparison
      && comparison.revision === operation.current && !receiptUnavailable(comparison.receipt);
    try {
      const [input, original] = await Promise.all([source.arrayBuffer(), protection.arrayBuffer()]);
      if (!isCurrent()) return;
      await pendingAuthorityChecks.get(authority);
      if (!isCurrent()) return;
      const verification = authority.verifyRestore(receipt, new Uint8Array(input), new Uint8Array(original));
      const releaseAuthority = () => {
        if (pendingAuthorityChecks.get(authority) === settled) pendingAuthorityChecks.delete(authority);
      };
      const settled = verification.then(releaseAuthority, releaseAuthority);
      pendingAuthorityChecks.set(authority, settled);
      await verification;
      if (isCurrent() && readGradeDraft().revision === draftRevision) setVerifiedAt(draftRevision);
    } catch (problem) {
      if (isCurrent()) {
        setComparisonError(problem instanceof Error ? problem.message : 'ファイルを照合できませんでした。');
      }
    } finally {
      if (activeComparison.current === comparison) {
        activeComparison.current = null;
        setChecking(false);
      }
    }
  }
  async function saveProtection(current: Receipt) {
    if (receiptUnavailable(current)) return;
    const revision = operation.current;
    setError('');
    try {
      await authority.protectionFile(current, text => download(text, shareFiles['restore-protection'][1]));
    } catch (problem) {
      if (revision === operation.current && !receiptUnavailable(current)) {
        setError(problem instanceof Error ? problem.message : '保護ファイルを取得できませんでした。');
      }
    }
  }
  async function restore() {
    if (!receipt || restoring.current || receiptUnavailable(receipt) || !verified || !confirmed || confirmedAt === null) return;
    const revision = operation.current;
    const draftStillCurrent = () => {
      const current = readGradeDraft();
      return !current.present && current.revision === confirmedAt;
    };
    if (!draftStillCurrent()) { setError(draftHoldMessage); return; }
    restoring.current = true;
    onBusyChange(true);
    try {
      const result = await authority.restore(receipt, () => revision === operation.current && draftStillCurrent());
      if (revision === operation.current) {
        closeRestore();
        setResultMessage('保護ファイルを照合し、復元した内容を保存しました。');
        onRestored(result);
      }
    } catch (problem) {
      // The authority consumes the receipt when a restore starts.
      if (revision !== operation.current) return;
      cancel();
      setError(Date.now() >= receipt.expiresAt ? restoreExpiredMessage
        : !draftStillCurrent() ? draftHoldMessage
        : problem instanceof Error ? problem.message : '復元を保留しました。');
    } finally { restoring.current = false; onBusyChange(false); }
  }

  return <section aria-label="新しい保存先のバックアップ" className="min-w-0 space-y-4 rounded-xl border border-slate-300 bg-white p-3 text-slate-900 sm:p-5">
    <div className="space-y-1">
      <h3 className="text-lg font-semibold text-[#002255]">バックアップと復元</h3>
      <p className={help}>保存済みの履修計画・取り込んだ成績・進捗を持ち出せます。成績取込の未保存の下書きは含まれません。</p>
    </div>
    <div className="grid gap-2 sm:grid-cols-2">
      <details className={panel} onToggle={event => setSaveOpen(event.currentTarget.open)}>
        <summary className={`${primary} w-fit cursor-pointer`}>バックアップを保存</summary>
        <div className="space-y-3">
          <button className={primary} type="button" disabled={disabled} onClick={() => void runExport(() => authority.exportAuthority(text => download(text, shareFiles.authority[1])))}>通常バックアップをダウンロード</button>
          <p className={help}><strong>Safari（Mac・iPhone）では端末共有から保存</strong>し、保存先でファイルを確認してください。</p>
          {saveOpen && !disabled && <BackupFileShare key={shareKey} {...shareProps} receipt={null} kind="authority" />}
        </div>
      </details>
      <div className={panel}>
        <button ref={restoreTrigger} className={primary} type="button" aria-expanded={restoreOpen} aria-controls={restoreId} disabled={disabled}
          onClick={() => { if (restoreOpen) closeRestore(); else setRestoreOpen(true); }}>バックアップから復元</button>
        <p className={help}>新版・旧版の通常バックアップを選び、変更内容を確認できます。</p>
      </div>
    </div>
    {resultMessage && <p className="text-sm text-emerald-800" role="status">{resultMessage}</p>}
    <div id={restoreId} hidden={!restoreOpen}>
      {restoreOpen && <div className="min-w-0 space-y-4">
        <ol aria-label="復元の手順" className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-slate-700">
          {steps.map((label, index) => <li key={label} aria-current={index === activeStep ? 'step' : undefined}
            className={index === activeStep ? 'rounded bg-blue-100 px-2 py-1 font-semibold text-[#002255]' : 'px-2 py-1'}>
            {index + 1}. {label}
          </li>)}
        </ol>
        <fieldset className={panel}>
          <legend className="px-1 font-semibold">1. 復元元を選ぶ</legend>
          <FilePicker label="復元に使う通常バックアップ" inputRef={firstFile} filename={inputName} disabled={disabled}
            onSelect={file => void prepare(file)} />
          <p className={help}>通常バックアップを選んでください。保存原文や復元専用の保護ファイルは復元元に使えません。</p>
          {reading && <p className={help} role="status">復元元を読み込んでいます。</p>}
        </fieldset>
        {!receipt && <details className={panel} open={expertOpen} onToggle={event => setExpertOpen(event.currentTarget.open)}>
          <summary className="cursor-pointer rounded text-sm font-semibold text-[#002255] focus-visible:outline focus-visible:outline-2">復旧用のファイルを保存</summary>
          <p className={help}>旧データの移行には旧版の通常バックアップを使います。新版・旧版の保存原文は、復旧に備えて端末に保管します。</p>
          <div className="flex min-w-0 flex-wrap gap-2">
            <button className={action} type="button" disabled={disabled} onClick={() => void runExport(() => authority.legacyBackup(text => download(text, shareFiles.legacy[1])))}>{shareFiles.legacy[0]}</button>
            <button className={action} type="button" disabled={disabled} onClick={() => void runExport(() => authority.legacyOriginals(text => download(text, shareFiles['legacy-originals'][1])))}>{shareFiles['legacy-originals'][0]}</button>
            <button className={action} type="button" disabled={disabled} onClick={() => void runExport(() => authority.authorityOriginal(text => download(text, shareFiles['authority-original'][1])))}>{shareFiles['authority-original'][0]}</button>
          </div>
          {authority.view().japaneseLiterature && <div className="space-y-2">
            <p className={help}>旧形式で表現できる状態のときだけ互換バックアップを作成できます。戻すには、そのファイルを復元元に選び、現在の新版原文を保護して照合・確定してください。</p>
            <button className={action} type="button" disabled={disabled} onClick={() => void runExport(() => authority.exportLegacyCompatibleAuthority(text => download(text, 'hosei-planner-compatible-backup.json')))}>旧互換バックアップを準備</button>
          </div>}
          {expertOpen && !disabled && <>
            <label className="block text-sm font-medium">共有する復旧用ファイル
              <select className="mt-1 block max-w-full rounded-md border border-slate-300 p-2" value={expertKind} disabled={sharing}
                onChange={event => setExpertKind(event.target.value as typeof expertKind)}>
                {expertKinds.map(kind => <option key={kind} value={kind}>{shareFiles[kind][0]}</option>)}
              </select>
            </label>
            <BackupFileShare key={`${shareKey}:${expertKind}`} {...shareProps} receipt={null} kind={expertKind} />
          </>}
        </details>}
        {receipt && <>
          <fieldset className={panel}>
            <legend ref={activeStep === 1 ? stepHeading : undefined} tabIndex={-1} className="px-1 font-semibold">2. 変更内容を確認</legend>
            <table className="w-full text-left text-sm">
              <caption className="sr-only">現在と復元後の件数</caption>
              <thead><tr className="border-b border-slate-200"><th scope="col" className="py-1">項目</th><th scope="col">現在</th><th scope="col">復元後</th></tr></thead>
              <tbody>
                <tr><th scope="row" className="py-1 font-normal">履修計画</th><td>{receipt.current.planned}</td><td>{receipt.incoming.planned}</td></tr>
                <tr><th scope="row" className="py-1 font-normal">取り込んだ成績</th><td>{receipt.current.official}</td><td>{receipt.incoming.official}</td></tr>
                <tr><th scope="row" className="py-1 font-normal">本人の履修回・進捗</th><td>{receipt.current.tracks}</td><td>{receipt.incoming.tracks}</td></tr>
              </tbody>
            </table>
            <p className={help}>{receipt.changed.length ? '変更がある項目：' + receipt.changed.join('、') : '表示した内容に差分はありません。'}</p>
            <p className="rounded-md bg-amber-50 p-2 text-sm font-medium text-amber-950">確定すると、現在の保存内容を選択したバックアップの内容で置き換えます。</p>
            {!reviewed && <button className={primary} type="button" disabled={disabled} onClick={() => { if (!receiptUnavailable(receipt)) setReviewed(true); }}>保護ファイルの保存へ進む</button>}
          </fieldset>
          {reviewed && <fieldset className={panel}>
            <legend ref={activeStep === 2 ? stepHeading : undefined} tabIndex={-1} className="px-1 font-semibold">3. 現在のデータを保護する</legend>
            <p className={help}>復元前のデータを保護するファイルです。通常バックアップとは別に端末へ保存し、復元後も保管してください。受付の有効期限は15分です。</p>
            <p className="break-all text-sm font-medium">{shareFiles['restore-protection'][1]}</p>
            <button className={action} type="button" disabled={disabled} onClick={() => void saveProtection(receipt)}>保護ファイルをダウンロード</button>
            <p className={help}><strong>Safari（Mac・iPhone）では端末共有から保存</strong>してください。</p>
            {!disabled && <BackupFileShare key={shareKey} {...shareProps} receipt={receipt} kind="restore-protection" />}
            <p className={help}>共有メニューが閉じても、保存先でファイルを確認するまでは進まないでください。保存し直しても取得できない場合は、復元を中止してください。</p>
            {!selecting && <button className={primary} type="button" disabled={disabled} onClick={() => { if (!receiptUnavailable(receipt)) setSelecting(true); }}>端末に保存したファイルの照合へ進む</button>}
          </fieldset>}
          {selecting && <>
            <fieldset className={panel}>
              <legend ref={activeStep === 3 ? stepHeading : undefined} tabIndex={-1} className="px-1 font-semibold">4. 2つのファイルを照合</legend>
              <p className={help}>この受付で選んだ元のバックアップと、端末に保存した復元前の保護ファイルを選び直してください。照合ではファイルの内容を確認します。書き出した回や時刻、端末への保存完了までは確認できません。</p>
              <FilePicker label="復元元：同じ通常バックアップを再選択" filename={source?.name} disabled={disabled}
                onSelect={file => changeSelection(setSource, file)} />
              <FilePicker label="保護用：保存した保護ファイルを再選択" filename={protection?.name} disabled={disabled}
                onSelect={file => changeSelection(setProtection, file)} />
              <button className={primary} type="button" disabled={disabled || checking || !source || !protection} onClick={() => void compare()}>2つのファイルを照合する</button>
              <p role="status" className={verified ? 'text-sm font-medium text-emerald-800' : help}>
                {checking ? '照合中…' : verified && disabled ? '処理中です。'
                  : verified ? '一致しました。内容を確認し、下で復元に同意できます。'
                  : verifiedAt !== null ? '下書きが変わりました。ファイルを再照合してください。'
                  : source && protection ? '2つのファイルの照合が必要です。' : '2つのファイルを選ぶと照合できます。'}
              </p>
              {comparisonError && <p role="alert" className="break-words text-sm text-red-800">{comparisonError} 元ファイルと保護ファイルを確認し、受付が無効な場合は復元元から選び直してください。</p>}
            </fieldset>
            <fieldset className={panel}>
              <legend ref={activeStep === 4 ? stepHeading : undefined} tabIndex={-1} className="px-1 font-semibold">5. 同意して復元</legend>
              {!verified && <p className={help}>2つのファイルが一致するまで復元できません。</p>}
              {confirmedAt !== null && !confirmed && <p className={help} role="alert">{draftHoldMessage}</p>}
              <label className="flex items-start gap-2 text-sm">
                <input className="mt-1" type="checkbox" disabled={disabled || !verified || gradeDraft.present} checked={confirmed} onChange={event => {
                  if (receiptUnavailable(receipt)) return;
                  invalidateShare();
                  const draft = readGradeDraft();
                  setConfirmedAt(event.target.checked && !draft.present && verifiedAt === draft.revision ? draft.revision : null);
                }} /> 現在の保存内容を置き換えることに同意する
              </label>
              <button className={primary} type="button" disabled={disabled || !confirmed || !verified} onClick={() => void restore()}>移行・復元を確定</button>
            </fieldset>
          </>}
        </>}
        {gradeDraft.present && <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-950"><a className="underline" href="#grade-import">成績取込の下書きを確認</a>。保存するか、確認して破棄した後で、ファイルを再照合して同意してください。</p>}
        {error && <p className="break-words text-sm text-red-800" role="alert">{error} {error !== restoreExpiredMessage && '必要に応じて復元元を選び直してください。'}</p>}
        <button className={action} type="button" disabled={disabled} onClick={closeRestore}>復元をキャンセル</button>
      </div>}
    </div>
    {exportError && <p role="alert" className="break-words text-sm text-red-800">{exportError}</p>}
  </section>;
}
