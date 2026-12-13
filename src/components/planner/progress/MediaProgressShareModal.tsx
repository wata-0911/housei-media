import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { toPng } from 'html-to-image';
import { mediaShareIntentUrl, mediaSharePost, mediaSharePresentation } from '../../../planner/progress/mediaSchooling';
import type { MediaSharePresentationGroup, MediaShareGroup, MediaShareTemplate } from '../../../planner/progress/mediaSchooling';
import {
  mediaPngKey,
  createMediaPngDownload,
  prepareMediaPngData,
  shareMediaPng,
  shareResultMessage,
} from '../../../planner/exports/mediaImageExport';

import { createPngFile } from '../../../planner/exports/pngExport';

type Props = { groups: MediaShareGroup[]; onClose: () => void };

async function copyText(text: string) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.append(textarea);
  textarea.select();
  const copied = document.execCommand('copy');
  textarea.remove();
  if (!copied) throw new Error('copy failed');
}

function ProgressGroups({ groups }: { groups: MediaSharePresentationGroup[] }) {
  return <div className="space-y-6">{groups.map(group => <section key={group.deliveryCategory} className="border-t border-[#dfd4c5] pt-4 first:border-t-0 first:pt-0">
    <h4 className="font-semibold text-[#002255]">{group.deliveryCategory}進捗</h4>
    <ul className="mt-2 space-y-2">{group.courses.map((course, index) => <li key={`${course.name}-${index}`} className="bg-white px-3 py-2.5 text-sm">
      <span className="block max-w-full break-words leading-snug [line-break:strict]">{course.name}</span>
      <span className="mt-1.5 flex flex-wrap gap-x-2 gap-y-1 tabular-nums sm:justify-end">
        {course.totalLessons === null
          ? <><span className="whitespace-nowrap">動画 {course.videoCompletedCount}回</span><span className="whitespace-nowrap">テスト {course.testCompletedCount}回（全回数未設定）</span></>
          : <><span className="whitespace-nowrap">動画 {course.videoCompletedCount}/{course.totalLessons}{course.videoDone ? ' ✅' : ''}</span><span className="whitespace-nowrap">テスト {course.testCompletedCount}/{course.totalLessons}{course.testDone ? ' ✅' : ''}</span></>}
      </span>{course.assessmentLines.length > 0 && <ul className="mt-2 space-y-1 border-t border-[#eee5d9] pt-2 text-xs leading-relaxed text-[#38465d]">{course.assessmentLines.map((assessment, assessmentIndex) => <li key={`${assessment.label}-${assessment.date}-${assessmentIndex}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 break-words"><span>{assessment.label} <span className="whitespace-nowrap">{assessment.date}</span></span><span className="whitespace-nowrap">{assessment.completed ? '実施済み ✅' : '未実施'}</span></li>)}</ul>}
    </li>)}</ul>
    <div className="mt-2 text-right text-sm font-semibold tabular-nums">{group.totalLessons === null ? <p>全回数未設定の科目あり</p> : <><p>動画トータル  {group.totalVideoCompleted}/{group.totalLessons}</p><p>テストトータル  {group.totalTestCompleted}/{group.totalLessons}</p></>}</div>
  </section>)}</div>;
}

type Download = ReturnType<typeof createMediaPngDownload>;
type Image = { dataUrl: string; file: File; download: Download | null };

function MediaImageActions({ cardRef, sharing, share }: {
  cardRef: RefObject<HTMLDivElement | null>;
  sharing: boolean;
  share: (file: File) => ReturnType<typeof shareMediaPng> | undefined;
}) {
  const work = useRef<{ mounted: boolean; generating: boolean; image: Image | null }>({
    mounted: false, generating: false, image: null,
  });
  const [image, setImage] = useState<Image | null>(null);
  const [generating, setGenerating] = useState(false);
  const [message, setMessage] = useState('');

  useLayoutEffect(() => {
    const lifetime = work.current;
    lifetime.mounted = true;
    return () => {
      lifetime.mounted = false;
      lifetime.image?.download?.dispose();
      lifetime.image = null;
    };
  }, []);

  async function generate() {
    const card = cardRef.current;
    const lifetime = work.current;
    if (!card || sharing || lifetime.generating) return;
    lifetime.generating = true;
    lifetime.image?.download?.dispose();
    lifetime.image = null;
    setImage(null);
    setGenerating(true);
    setMessage('画像を準備しています…');

    try {
      const { dataUrl, blob } = await prepareMediaPngData(card, toPng);
      if (!lifetime.mounted) return;
      const file = createPngFile(blob, 'メディアスクーリング進捗.png');
      let download: Download | null = null;
      try { download = createMediaPngDownload(file); } catch { /* The preview and file sharing can still work. */ }
      const next = { dataUrl, file, download };
      lifetime.image = next;
      setImage(next);
      setMessage(download ? 'PNGを生成しました。' : 'ダウンロードを準備できませんでした。共有・保存または画像の長押しをお試しください。');
    } catch {
      if (lifetime.mounted) setMessage('画像を生成できませんでした。もう一度お試しください。');
    } finally {
      lifetime.generating = false;
      if (lifetime.mounted) setGenerating(false);
    }
  }

  async function shareImage() {
    if (!image || work.current.image !== image || generating) return;
    const operation = share(image.file);
    if (!operation) return;
    const result = await operation;
    if (work.current.mounted && work.current.image === image) setMessage(shareResultMessage(result));
  }

  return <>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-medium text-[#002255]">画像プレビュー</h3>
      <button type="button" onClick={generate} disabled={generating || sharing} className="planner-button planner-button--navy border border-[#002255] bg-[#002255] px-3 py-2 text-sm text-white disabled:opacity-50">
        {generating ? '画像を作成中…' : '画像生成'}
      </button>
      {image && <button type="button" onClick={shareImage} disabled={sharing} className="planner-button planner-button--navy border border-[#002255] bg-[#002255] px-3 py-2 text-sm text-white disabled:opacity-50">
        {sharing ? '共有中…' : '共有・保存'}
      </button>}
    </div>
    {image && <>
      {!sharing && image.download && <a
        href={image.download.url}
        download={image.file.name}
        onClick={event => {
          if (!work.current.mounted || work.current.image !== image || sharing) { event.preventDefault(); return; }
          image.download?.markDownload();
          setMessage('保存先をご確認ください。反応がない場合は共有・保存または画像の長押しをお試しください。');
        }}
        className="planner-button inline-block border border-[#002255] px-3 py-2 text-sm"
      >ファイルをダウンロード</a>}
      <div className="mt-4 border border-gray-200 bg-white p-3">
        <p className="mb-2 text-sm text-gray-700">生成されたPNGの確認</p>
        <img src={image.download?.url ?? image.dataUrl} alt="生成されたメディア進捗画像" className="w-full border border-gray-200" />
        <p className="mt-2 text-sm text-gray-700">保存できない場合は、共有・保存から端末の保存先を選ぶか、画像を長押しして保存できるかお試しください。</p>
      </div>
    </>}
    <p role="status" aria-live="polite" className="min-h-5 text-sm text-[#002255]">{message}</p>
  </>;
}

export default function MediaProgressShareModal({ groups, onClose }: Props) {
  const cardRef = useRef<HTMLDivElement>(null);
  const activeShare = useRef(false);
  const [sharing, setSharing] = useState(false);
  const [comment, setComment] = useState('');
  const [template, setTemplate] = useState<MediaShareTemplate>('progress');
  const [message, setMessage] = useState('');
  const post = mediaSharePost(groups, comment, template);
  const presentation = mediaSharePresentation(groups, template);
  const date = new Intl.DateTimeFormat('ja-JP', { year: 'numeric', month: 'long', day: 'numeric' }).format(new Date());
  const imageKey = mediaPngKey(presentation, comment, date, template);

  function share(file: File) {
    if (activeShare.current) return;
    activeShare.current = true;
    setSharing(true);
    return shareMediaPng(file, navigator).finally(() => {
      activeShare.current = false;
      setSharing(false);
    });
  }

async function handleCopy() {
  try { await copyText(post); setMessage('投稿文をコピーしました。'); } catch { setMessage('コピーできませんでした。投稿文を選択してコピーしてください。'); }
}
function handleXPost() {
  const popup = window.open(mediaShareIntentUrl(post), '_blank', 'noopener,noreferrer');
  if (popup) popup.opener = null;
}

return <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/55 p-0 sm:items-center sm:p-6" role="presentation">
  <section role="dialog" aria-modal="true" aria-labelledby="media-share-title" className="max-h-[94vh] w-full max-w-2xl overflow-y-auto bg-white shadow-2xl sm:max-h-[90vh] sm:rounded-sm">
    <div className="flex items-start justify-between gap-4 border-b border-gray-200 px-4 py-4 sm:px-6"><div><h2 id="media-share-title" className="text-lg font-medium text-[#002255]">メディア進捗を共有</h2><p className="mt-1 text-sm text-gray-600">年間履修計画にあるメディア科目をまとめて共有します。</p></div><button type="button" onClick={onClose} className="planner-button shrink-0 border border-gray-300 px-3 py-2 text-sm" aria-label="共有モーダルを閉じる">閉じる</button></div>
    <div className="space-y-6 p-4 sm:p-6">
      <div>
        <MediaImageActions key={imageKey} cardRef={cardRef} sharing={sharing} share={share} />
        <fieldset className="mb-4"><legend className="text-sm text-gray-700">共有テンプレ</legend><div className="mt-2 flex flex-wrap gap-2"><label className={`cursor-pointer border px-3 py-2 text-sm ${template === 'progress' ? 'border-[#002255] bg-[#eef4fb]' : 'border-gray-300'}`}><input className="mr-1.5" type="radio" name="media-share-template" checked={template === 'progress'} onChange={() => setTemplate('progress')} />進捗のみ</label><label className={`cursor-pointer border px-3 py-2 text-sm ${template === 'progress_with_assessments' ? 'border-[#002255] bg-[#eef4fb]' : 'border-gray-300'}`}><input className="mr-1.5" type="radio" name="media-share-template" checked={template === 'progress_with_assessments'} onChange={() => setTemplate('progress_with_assessments')} />進捗＋試験</label></div></fieldset>
        <label className="mb-3 block text-sm text-gray-700">ひとこと（任意）<textarea value={comment} maxLength={280} rows={2} onChange={event => setComment(event.target.value)} placeholder="例: 少しずつ進めています" className="mt-1 w-full resize-y border border-gray-300 p-2" /></label>
        <div className="overflow-hidden border border-[#d6c6af] bg-[#fffaf3]"><div ref={cardRef} className="bg-[#fffaf3] p-5 text-left text-[#18243b] sm:p-7"><p className="text-xs font-semibold tracking-[0.16em] text-[#a34700]">HOSEI TSUSHIN</p><h3 className="mt-2 text-xl font-semibold tracking-wide text-[#002255]">メディアスクーリング進捗</h3><div className="mt-5"><ProgressGroups groups={presentation} /></div>{comment.trim() && <p className="mt-5 whitespace-pre-wrap border-t border-[#dfd4c5] pt-3 text-sm leading-relaxed">{comment.trim()}</p>}<p className="mt-5 text-right text-xs text-gray-500">{date}</p></div></div>
      </div>
      <div className="border-t border-gray-200 pt-5"><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="font-medium text-[#002255]">投稿文プレビュー</h3><div className="flex flex-wrap gap-2"><button type="button" onClick={handleXPost} className="planner-button planner-button--navy border border-[#002255] bg-[#002255] px-3 py-2 text-sm text-white">Xに投稿</button><button type="button" onClick={handleCopy} className="planner-button border border-[#002255] px-3 py-2 text-sm">投稿文をコピー</button></div></div><pre className="whitespace-pre-wrap break-words bg-gray-50 p-4 text-sm leading-relaxed text-gray-800">{post}</pre>{post.length > 280 && <p className="mt-2 text-sm text-amber-800">Xの文字数目安（280文字）を超えています。本文は省略していません。</p>}</div>
      <p
        role="status"
        aria-live="polite"
        className="min-h-5 text-sm text-[#002255]"
      >
        {message}
      </p>
    </div>
  </section>
</div>;
}
