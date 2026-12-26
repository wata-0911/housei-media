import type { Mapping, Offering, PlannerCatalog, PlannerItem, PublicCourse } from '../plannerCatalog';
import { createMappingResolver } from '../plannerHelpers';
import { summarizeCredits } from '../calculations';
import { plannerItemCreditContribution } from '../progress/plannerItemCredits';
import type { ImportedCourseAchievement } from '../gradeImport/gradeImportApply';

export const creditCategories = ['一般教育：人文', '一般教育：社会', '一般教育：自然', '一般教育：その他', '外国語', '保健体育', '専門教育'] as const;
export const classificationStates = ['選択した所属のカリキュラム対象外', '教職等・通常カリキュラム対象外', '対応情報を確認中', '所属を選択すると区分を表示'] as const;
export type CreditCategory = typeof creditCategories[number];
export type CreditClassification = CreditCategory | typeof classificationStates[number] | 'コース確定後に区分を表示';
export const isCreditCategory = (value: CreditClassification): value is CreditCategory => creditCategories.some(category => category === value);
/** Only explicit, recognisable grade-table labels override catalog mapping. */
export function categoryFromImportRaw(raw: string | null): CreditCategory | null {
  if (!raw) return null;
  const value = raw.normalize('NFKC').replace(/[\s\u3000]/g, '');
  if (value.includes('外国語')) return '外国語';
  if (value.includes('保健') || value.includes('体育')) return '保健体育';
  if (value.includes('専門')) return '専門教育';
  if (value.includes('人文')) return '一般教育：人文';
  if (value.includes('社会')) return '一般教育：社会';
  if (value.includes('自然')) return '一般教育：自然';
  if (value.includes('その他')) return '一般教育：その他';
  return null;
}
export const selectablePrograms = (catalog: PlannerCatalog) => catalog.programs.filter(p => !p.isCommon);

// Exact catalog values only: preserve legacy text without interpreting it.
export function termOptions(offerings: Offering[]) {
  return [...new Set(offerings.flatMap(o => [o.deliveryCategory, o.period]).filter((v): v is string => v !== null && v !== ''))];
}

export function deliveryLabel(offering: Offering) {
  if (offering.method === 'correspondence') return '通信学習';
  return offering.deliveryCategory || '未分類';
}

export function groupAnnualPlan(items: PlannerItem[], offerings: Map<string, Offering>) {
  const years = [...new Set(items.map(i => i.plannedYear))].sort((a, b) => a === null ? 1 : b === null ? -1 : a - b);
  return years.map(year => {
    const groups = new Map<string, PlannerItem[]>();
    for (const item of items.filter(i => i.plannedYear === year)) {
      const offering = offerings.get(item.offeringId);
      if (!offering) throw new Error(`Unknown offering: ${item.offeringId}`);
      const label = deliveryLabel(offering);
      groups.set(label, [...(groups.get(label) ?? []), item]);
    }
    return { year, groups: [...groups].map(([label, entries]) => ({ label, items: entries })) };
  });
}

export type AnnualCreditLimitStatus =
  | 'safe'
  | 'at_limit'
  | 'exceeded'
  | 'unknown';

export function annualCreditLimitStatus(
  row: AnnualCreditLimitReference
): AnnualCreditLimitStatus {
  if (row.exceedsOfficial49) return 'exceeded';
  if (row.unknownCorrespondenceItems > 0) return 'unknown';
  if (row.knownTotalCredits === 49) return 'at_limit';
  return 'safe';
}

export type AnnualCreditLimitReference = {
  year: number;
  correspondenceCredits: number;
  /** Correspondence credits are a known subtotal when this count is nonzero. */
  unknownCorrespondenceItems: number;
  schoolingRegistrationCredits: number;
  knownTotalCredits: number;
  /** True when the known subtotal alone exceeds 49; false does not resolve unknowns. */
  exceedsOfficial49: boolean;
};

/** Advisory only: does not infer teacher-training/qualification courses or thesis year. */
export function annualCreditLimitReferences(items: PlannerItem[], offerings: Map<string, Offering>, officialAchievements: ImportedCourseAchievement[] = []): AnnualCreditLimitReference[] {
  const rows = new Map<number, AnnualCreditLimitReference>();
  const sources = new Map(officialAchievements.map(row => [row.id, row]));
  for (const item of items) {
    if (item.plannedYear === null) continue;
    const offering = offerings.get(item.offeringId);
    if (!offering) continue;
    // Correspondence counts the enrollment's intended earned credits; schooling
    // counts registration credits even when its Course contribution is smaller.
    const source = offering.method === 'correspondence' && item.status === 'earned' && item.importedSourceCourseId
      ? sources.get(item.importedSourceCourseId) : undefined;
    // A linked earned source owns the official value, including zero and null.
    // Do not write it into learner-explicit metadata or fall back from null.
    const credits = offering.method === 'correspondence'
      ? source ? source.earnedCreditsTotal : plannerItemCreditContribution(item, offering)
      : offering.credits;
    const row = rows.get(item.plannedYear) ?? { year: item.plannedYear, correspondenceCredits: 0, unknownCorrespondenceItems: 0, schoolingRegistrationCredits: 0, knownTotalCredits: 0, exceedsOfficial49: false };
    if (credits === null) {
      if (offering.method !== 'correspondence') continue;
      row.unknownCorrespondenceItems += 1;
    } else if (offering.method === 'correspondence') row.correspondenceCredits += credits;
    else row.schoolingRegistrationCredits += credits;
    row.knownTotalCredits = row.correspondenceCredits + row.schoolingRegistrationCredits;
    row.exceedsOfficial49 = row.knownTotalCredits > 49 || row.schoolingRegistrationCredits > 49;
    rows.set(item.plannedYear, row);
  }
  return [...rows.values()].sort((a, b) => a.year - b.year);
}

function mappingCategory(mapping: Mapping): CreditClassification {
  if (mapping.category === '一般教育' && ['人文', '社会', '自然', 'その他'].includes(mapping.field ?? '')) {
    return `一般教育：${mapping.field}` as CreditCategory;
  }
  if (mapping.category === '外国語' || mapping.category === '保健体育' || mapping.category === '専門教育') return mapping.category;
  return '対応情報を確認中';
}

export function createCreditClassifier(catalog: PlannerCatalog, scopeId: string | null) {
  const resolve = createMappingResolver(catalog);
  const selected = selectablePrograms(catalog).some(p => p.scopeId === scopeId);
  const common = new Set(catalog.programs.filter(p => p.isCommon).map(p => p.scopeId));
  return (offering: Offering): CreditClassification => {
    if (offering.resolutionStatus === 'outside_mapping_scope') return '教職等・通常カリキュラム対象外';
    if (offering.resolutionStatus !== 'matched' || offering.mappingIds.length === 0) return '対応情報を確認中';
    if (!selected) return '所属を選択すると区分を表示';
    const mappings = resolve(offering).filter(m => m.scopeId === scopeId || common.has(m.scopeId));
    if (mappings.length === 0) return '選択した所属のカリキュラム対象外';
    const categories = new Set(mappings.map(mappingCategory));
    return categories.size === 1 ? [...categories][0] : '対応情報を確認中';
  };
}

export function summarizeCategories(items: PlannerItem[], catalog: PlannerCatalog, scopeId: string | null, publicCourses: PublicCourse[] = [], extraItems: PlannerItem[] = [], extraOfferings: Offering[] = [], extraCategoryOverrides: Map<string, CreditCategory> = new Map()) {
  const offerings = new Map([...catalog.offerings, ...extraOfferings].map(o => [o.id, o]));
  const classify = createCreditClassifier(catalog, scopeId);
  const grouped = new Map<CreditClassification, PlannerItem[]>([...creditCategories, ...classificationStates].map(c => [c, []]));
  for (const item of [...items, ...extraItems]) {
    const offering = offerings.get(item.offeringId);
    if (!offering) throw new Error(`Unknown offering: ${item.offeringId}`);
    grouped.get(extraCategoryOverrides.get(item.offeringId) ?? classify(offering))!.push(item);
  }
  return [...creditCategories, ...classificationStates].map(category => {
    const summary = summarizeCredits(grouped.get(category)!, offerings);
    // Public courses are actual completed professional credits even when the
    // separate graduation cap excludes their excess from graduation counting.
    if (category === '専門教育') {
      const count = publicCourses.length;
      for (const status of ['earned', 'in_progress', 'planned'] as const) summary[status] += publicCourses.filter(course => course.status === status).length * 2;
      return { category, count: grouped.get(category)!.length + count, ...summary };
    }
    return { category, count: grouped.get(category)!.length, ...summary };
  });
}
