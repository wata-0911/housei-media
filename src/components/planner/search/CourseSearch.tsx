import { curriculumOfferingAdvisories, type CurriculumProgressResult } from '../../../planner/progress/curriculumCourseProgress';
import ClassificationLabel from '../common/ClassificationLabel';
import type { createCreditClassifier } from '../../../planner/planning/annualPlan';
import { useLayoutEffect, useRef, useState } from 'react';
import type { Offering } from '../../../planner/plannerCatalog';
import { searchOfferings, type SearchMatchMode } from '../../../planner/calculations';
import { matchesPublicCourseSearch, PUBLIC_COURSE_TITLE } from '../../../planner/planning/publicCourses';
import { createSearchYearAssessment, showSyntheticPublicCourse, type AcademicYearLevel } from '../../../planner/planning/yearEligibility';
import type { PlannerCatalog } from '../../../planner/plannerCatalog';

type Props = { curriculumProgress?: CurriculumProgressResult; classify: ReturnType<typeof createCreditClassifier>; catalog: PlannerCatalog; selectedScopeId: string | null; japaneseCoursePending: boolean; offerings: Offering[]; addedIds: Set<string>; disabled: boolean; onAdd: (id: string) => void; onAddPublicCourse: () => void };
export default function CourseSearch({ curriculumProgress, classify, catalog, selectedScopeId, japaneseCoursePending, offerings, addedIds, disabled, onAdd, onAddPublicCourse }: Props) {
  const [query, setQuery] = useState('');
  const [matchMode, setMatchMode] = useState<SearchMatchMode>('partial');
  const [limit, setLimit] = useState(30);
  const firstNewRow = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    // Only an explicit expansion increases the limit. Filter resets should keep focus.
    if (limit > 30) firstNewRow.current?.focus();
  }, [limit]);
  const resetLimit = (control: HTMLElement) => {
    // A change event can arrive before focus has left the results being collapsed.
    if (limit > 30 && firstNewRow.current?.parentElement?.contains(document.activeElement)) {
      control.focus();
    }
    setLimit(30);
  };
  const [targetYear, setTargetYear] = useState<AcademicYearLevel | null>(null);
  const [includeUnknown, setIncludeUnknown] = useState(false);
  const resultsList = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    // Reset only the list after filtering, including when the limit is already 30.
    if (resultsList.current) resultsList.current.scrollTop = 0;
  }, [query, matchMode, targetYear, includeUnknown]);
  const queryMatches = searchOfferings(offerings, query, matchMode);
  const assessYear = createSearchYearAssessment(catalog, selectedScopeId, japaneseCoursePending);
  const assessed = queryMatches.map(offering => ({ offering, ...assessYear(offering, targetYear) }));
  const matches = assessed.filter(({ eligibility }) => eligibility === null || eligibility === 'eligible'
    || (includeUnknown && eligibility === 'unknown'));
  const includesPublicCourse = matchMode === 'partial' ? matchesPublicCourseSearch(query) : query.normalize('NFKC').trim() === PUBLIC_COURSE_TITLE;
  const showPublicCourse = includesPublicCourse && showSyntheticPublicCourse(targetYear, includeUnknown);
  const eligibleCount = assessed.filter(({ eligibility }) => eligibility === 'eligible').length;
  const unknownCount = assessed.filter(({ eligibility }) => eligibility === 'unknown').length;
  const showOrigin = (offering: Offering) => offering.department && offering.subjectCode
    && offerings.some(other => other.id !== offering.id && other.name === offering.name && other.subjectCode === offering.subjectCode);
  const shown = Math.min(limit, matches.length);
  const remaining = matches.length - shown;
  return <section aria-labelledby="course-search-heading" className="bg-white border border-gray-200 p-5 sm:p-7">
    <h2 id="course-search-heading" className="text-xl text-[#002255] mb-5">科目を探す</h2>
    <p className="mb-4 text-sm text-gray-600">検索結果は方式・開講期を含め2026年度カタログの情報です。追加時の履修予定年度は未設定で、追加後に編集できます。2027年度以降の開講状況は未確認です。</p>
    <p className="mb-4 text-sm text-gray-600">履修予定年度が未設定でも、各科目の算入条件に応じて予定込み単位に反映されます。ただし、プランナーの年度別49単位上限の参考集計には含まれません。年度別に確認する場合は履修予定年度を設定してください。</p>
    <label htmlFor="course-query" className="block text-sm mb-2">科目名・科目コード・クラスコード・開講区分・期</label>
    <input id="course-query" aria-describedby="course-search-help" type="search" value={query} onChange={event => { setQuery(event.target.value); resetLimit(event.currentTarget); }}
      placeholder="例：政治学、前期メディア" className="w-full scroll-mt-24 border border-gray-300 p-3 rounded-sm focus:ring-2 focus:ring-[#002255]" />
    <fieldset className="mt-3">
      <legend className="text-sm mb-2">検索方法</legend>
      <div className="flex flex-wrap gap-2">
        {([['partial', '部分一致'], ['exact', '完全一致']] as const).map(([mode, label]) => <label key={mode}
          className={`flex min-h-11 items-center gap-2 border rounded-sm px-3 py-2 cursor-pointer ${matchMode === mode ? 'border-[#002255] bg-blue-50 text-[#002255]' : 'border-gray-300'}`}>
          <input type="radio" name="course-search-match-mode" value={mode} checked={matchMode === mode}
            onChange={event => { setMatchMode(mode); resetLimit(event.currentTarget); }} />{label}
        </label>)}
      </div>
    </fieldset>
    <p id="course-search-help" className="mt-2 text-xs text-gray-600">{matchMode === 'partial'
      ? '空白で区切った語をすべて含む科目を検索します。コード・開講区分・期も対象です。'
      : '科目名全体が一致する科目を検索します。語の間の空白も比較します。'}全角・半角、英字の大小、前後の空白は区別しません。空欄ではすべて表示します。</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,12rem)_1fr] sm:items-end">
      <label className="block text-sm">履修可能学年
        <select value={targetYear ?? ''} onChange={event => { setTargetYear(event.target.value === '' ? null : Number(event.target.value) as AcademicYearLevel); resetLimit(event.currentTarget); }} className="mt-1 block w-full border border-gray-300 bg-white p-2">
          <option value="">すべて</option><option value="1">1年</option><option value="2">2年</option><option value="3">3年</option><option value="4">4年</option>
        </select>
      </label>
      {targetYear !== null && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={includeUnknown} onChange={event => { setIncludeUnknown(event.target.checked); resetLimit(event.currentTarget); }} />履修可否が判定できない科目も表示</label>}
    </div>
    {selectedScopeId === null && targetYear !== null && <p className="mt-3 text-xs text-gray-600">{japaneseCoursePending
      ? '開講の学年と日本文学科のコース対応が一致しない科目は判定保留です。'
      : '所属を選択すると履修可能学年をより正確に判定できます。'}</p>}
    <p role="status" aria-atomic="true" className="text-sm text-gray-600 my-4">
      一般開講（全{offerings.length}件）：条件に一致 {matches.length}件、表示 {shown}件、残り {remaining}件。
      {targetYear !== null && <>一般開講の学年判定（絞り込み前）：{targetYear}年次で履修可 {eligibleCount}件、判定保留 {unknownCount}件。</>}
      <span className="block">公開科目（別枠）：{showPublicCourse ? (targetYear === null ? '1件表示' : '1件表示（学年判定保留）') : '表示なし'}。</span>
    </p>
    {matches.length === 0 && !showPublicCourse && <p className="py-6 text-gray-600">一致する科目はありません。検索語を変えてください。</p>}
    <ul ref={resultsList} aria-label="検索結果" tabIndex={0} className="divide-y divide-gray-100 max-h-[36rem] overflow-y-auto pr-2">
      {showPublicCourse && <li className="py-4 flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
        <div className="min-w-0">
          <h3 className="font-medium break-words">公開科目</h3>
          <p className="text-sm text-gray-600 mt-1">他学部・他学科公開科目 / 2単位</p>
          {targetYear !== null && <p className="text-xs text-gray-500 mt-1">履修可能学年: 判定保留</p>}
          <p className="text-xs text-gray-500 mt-1">追加後に実際の科目名へ変更できます</p>
        </div>
        <button type="button" disabled={disabled} onClick={onAddPublicCourse} aria-label={disabled ? '計画に追加（現在利用できません）：公開科目' : '計画に追加：公開科目'}
          className="planner-button planner-button--navy shrink-0 rounded-sm bg-[#002255] text-white px-4 py-2 text-sm disabled:bg-gray-200 disabled:text-gray-600">計画に追加</button>
      </li>}
      {matches.slice(0, limit).map(({ offering: o, label }, index) => {
        const origin = showOrigin(o) ? o.department : null;
        const delivery = o.deliveryCategory ?? (o.method === 'correspondence' ? '通信学習' : 'スクーリング');
        const added = addedIds.has(o.id);
        const action = added ? '追加済み' : disabled ? '計画に追加（現在利用できません）' : '計画に追加';
        const identity = [o.name, delivery, o.period, o.subjectCode && `科目コード ${o.subjectCode}`,
          o.classCode && `クラス ${o.classCode}`, origin && `開講元 ${origin}`].filter(Boolean).join('、');
        return <li key={o.id} ref={index === limit - 30 ? firstNewRow : undefined} tabIndex={-1}
          className="focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#002255] py-4 flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
          <div className="min-w-0">
            <h3 className="font-medium break-words">{o.name}</h3>
            <ClassificationLabel value={classify(o)} />
            <p className="text-sm text-gray-600 mt-1">{[delivery, o.period, o.credits === null ? '単位数不明' : `${o.credits}単位`].filter(Boolean).join(' / ')}</p>
            <p className="text-xs text-gray-500 mt-1">科目コード：{o.subjectCode ?? '—'} / クラス：{o.classCode ?? '—'}</p>
            {origin && <p className="text-xs text-gray-500 mt-1">開講元：{origin}</p>}
            <p className="text-xs text-gray-500 mt-1">{label}</p>
            {curriculumProgress && curriculumOfferingAdvisories(o, curriculumProgress).map(warning => <p key={warning} className="mt-2 text-xs text-amber-900">{warning}</p>)}
          </div>
          <button type="button" disabled={disabled || added} onClick={() => onAdd(o.id)} aria-label={`${action}：${identity}`}
            className="planner-button planner-button--navy shrink-0 rounded-sm bg-[#002255] text-white px-4 py-2 text-sm disabled:bg-gray-200 disabled:text-gray-600">{added ? '追加済み' : '計画に追加'}</button>
        </li>;
      })}
    </ul>
    {limit < matches.length && <button type="button" onClick={() => setLimit(limit + 30)} className="planner-button mt-5 border border-[#002255] text-[#002255] px-5 py-2">さらに{Math.min(30, remaining)}件表示</button>}
  </section>;
}
