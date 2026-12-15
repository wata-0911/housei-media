import { japaneseLiteratureScopes } from '../../../planner/graduation/japaneseLiterature';
import type { GraduationProfile, PlannerCatalog, ThesisProgress, ThesisSelection } from '../../../planner/plannerCatalog';
import GraduationProfileSettings from './GraduationProfileSettings';
import ProfileBasicSettings from './ProfileBasicSettings';
import ProgramSettings from './ProgramSettings';

type Props = {
  catalog: PlannerCatalog;
  scopeId: string | null;
  japaneseCoursePending?: boolean;
  japaneseCoursePendingStartsV6?: boolean;
  unassignedThesis?: ThesisProgress['status'] | null;
  onJapaneseCoursePending?: () => void;
  onApplyUnassignedThesis?: () => void;
  profile: GraduationProfile;
  disabled: boolean;
  recognitionWarning?: string | null;
  thesis: ThesisProgress;
  onScopeChange: (scopeId: string | null) => void;
  onProfileChange: (profile: GraduationProfile) => void;
  onThesisSelectionChange: (selection: ThesisSelection) => void;
  onThesisStatusChange: (status: ThesisProgress['status']) => void;
};

export default function PlannerProfileTab(props: Props) {
  return <div className="space-y-6">
    <ProfileBasicSettings catalog={props.catalog} scopeId={props.scopeId}
      japaneseCoursePending={props.japaneseCoursePending} japaneseCoursePendingStartsV6={props.japaneseCoursePendingStartsV6}
      onJapaneseCoursePending={props.onJapaneseCoursePending} profile={props.profile} disabled={props.disabled}
      onScopeChange={props.onScopeChange} onProfileChange={props.onProfileChange} />
    <ProgramSettings
      catalog={props.catalog}
      scopeId={props.scopeId}
      japaneseCoursePending={props.japaneseCoursePending}
      thesis={props.thesis}
      disabled={props.disabled}
      onThesisSelectionChange={props.onThesisSelectionChange}
      onThesisStatusChange={props.onThesisStatusChange}
    />
    {!props.japaneseCoursePending && props.unassignedThesis && <section className="bg-white border border-gray-200 p-5 sm:p-7" aria-label="コース確定前の卒業論文記録">
      <p className="text-sm">コース確定前の卒論記録を保持しています。日本文学科のコースを選び、内容を確認してから適用できます。</p>
      {props.scopeId && japaneseLiteratureScopes(props.catalog).includes(props.scopeId) && <button className="mt-2 underline disabled:opacity-50" type="button" disabled={props.disabled} onClick={props.onApplyUnassignedThesis}>コース確定前の卒論記録を適用</button>}
    </section>}
    <GraduationProfileSettings profile={props.profile} catalog={props.catalog} scopeId={props.scopeId} japaneseCoursePending={props.japaneseCoursePending} disabled={props.disabled} recognitionWarning={props.recognitionWarning} heading="認定単位・卒業判定設定" hideBasicFields onChange={props.onProfileChange} />
    <section aria-labelledby="account-storage-heading" className="bg-white border border-gray-200 p-5 sm:p-7">
      <h2 id="account-storage-heading" className="text-xl text-[#002255]">アカウント・データ保存</h2>
      <p className="mt-3 text-sm leading-relaxed text-gray-600">現在、履修計画やプロフィールはこのブラウザに保存されます。アカウント・クラウド保存は今後対応予定です。</p>
    </section>
  </div>;
}
