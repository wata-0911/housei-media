import { exactImportedCurriculumId, plannerItemsWithoutOfficialEarned } from '../graduation/officialCourseCredits';
import { isNativeComponentSnapshot, type ImportedCourseAchievement, type ImportedStudyRecord } from './gradeImportApply';
import { isMediaSchooling } from '../progress/mediaSchooling';
import { categoryFromImportRaw, type CreditCategory } from '../planning/annualPlan';
import { resolveSafeImportedCourseId } from './importedAchievementIdentity';
import type { ImportedCourseUserMeta, Offering, PlannerItem, PlannerState } from '../plannerCatalog';
import type { PlannerCatalog } from '../plannerCatalog';
import { matchedNameOfferings } from './importedAchievementRepair';

export type ImportedAchievementWarning = { rawName: string; reason: string };
export type ImportedMediaAchievement = { sourceCourseId: string; rawName: string; academicYear: number | null; term: string | null; earnedCreditsTotal: number; schoolingCreditsTotal: number | null; records: ImportedStudyRecord[]; offering: Offering };
export type ImportedMediaPending = { sourceCourseId: string; rawName: string; candidates: Offering[] };
/** An unresolved grade-table row that has a safe Media offering and learner lifecycle context. */
export type ImportedManagedMedia = { sourceCourseId: string; rawName: string; meta: ImportedCourseUserMeta; offering: Offering };
type ManagedImportedMedia = {
  media: ImportedManagedMedia[];
  pending: ImportedMediaPending[];
  claims: Map<string, string[]>;
};
export type DerivedImportedAchievements = { plannerItems: PlannerItem[]; items: PlannerItem[]; offerings: Offering[]; categoryItems: PlannerItem[]; categoryOfferings: Offering[]; warnings: ImportedAchievementWarning[]; media: ImportedMediaAchievement[]; mediaPending: ImportedMediaPending[]; unclassified: ImportedCourseAchievement[]; classifiedCredits: number; categoryOverrides: Map<string, CreditCategory> };

function mediaOfferingFor(group: ImportedStudyRecord[], manuallyLinked: Offering | undefined, courseId: string, offerings: Map<string, Offering>): Offering | undefined {
  // An explicit choice always wins.  In particular, a learner's explicit
  // non-Media choice must not be silently replaced with a derived Media one.
  if (manuallyLinked) return isMediaSchooling(manuallyLinked) ? manuallyLinked : undefined;

  const mediaCandidates = [...offerings.values()].filter(offering => offering.courseId === courseId && isMediaSchooling(offering));
  const terms = group.filter(record => record.method === 'schooling').flatMap(record => [record.term, record.rawTerm]).filter((term): term is string => typeof term === 'string').map(term => term.normalize('NFKC').replace(/\s/g, ''));
  const candidatesFor = (category: string) => mediaCandidates.filter(offering => offering.deliveryCategory === category);
  for (const category of ['前期メディア', '後期メディア']) {
    if (terms.some(term => term.includes(category))) {
      const candidates = candidatesFor(category);
      return candidates.length === 1 ? candidates[0] : undefined;
    }
  }
  if (terms.some(term => term.includes('メディア'))) return mediaCandidates.length === 1 ? mediaCandidates[0] : undefined;
  const normalCandidates = [...offerings.values()].filter(offering => offering.courseId === courseId && offering.method === 'schooling' && !isMediaSchooling(offering));
  if (mediaCandidates.length === 1 && normalCandidates.length === 0) return mediaCandidates[0];
  return undefined;
}

function mediaCandidatesForCourse(courseId: string | null, offerings: Map<string, Offering>): Offering[] {
  return courseId === null ? [] : [...offerings.values()].filter(offering => offering.courseId === courseId && isMediaSchooling(offering));
}

function candidateMedia(row: ImportedCourseAchievement, offerings: Map<string, Offering>): Offering[] {
  return [...new Map(row.candidateOfferingIds.flatMap(id => offerings.get(id)).filter((offering): offering is Offering => Boolean(offering && offering.resolutionStatus === 'matched' && isMediaSchooling(offering))).map(offering => [offering.id, offering])).values()];
}

function derivedMediaOffering(row: ImportedCourseAchievement, group: ImportedStudyRecord[], offerings: Map<string, Offering>): Offering | undefined {
  const selectionSource = row.selectionSource ?? (row.selectedOfferingId ? 'manual' : 'none');
  const manual = selectionSource === 'manual' && row.selectedOfferingId ? offerings.get(row.selectedOfferingId) : undefined;
  // A manual choice is authoritative, including an explicit normal-schooling
  // selection that intentionally keeps this row out of Media progress.
  if (manual) return isMediaSchooling(manual) ? manual : undefined;

  // The shared resolver may use an exact source identity, the constrained v14
  // base-name repair, or matched import candidates. mediaOfferingFor adds the
  // Media-specific safeguard for normal-schooling competition.
  const courseId = resolveSafeImportedCourseId(row, offerings);
  const resolved = courseId ? mediaOfferingFor(group, undefined, courseId, offerings) : undefined;
  if (resolved) return resolved;

  const candidates = candidateMedia(row, offerings);
  const candidateIds = new Set(row.candidateOfferingIds);
  const candidateCourseIds = new Set(candidates.map(candidate => candidate.courseId).filter((id): id is string => id !== null));
  const normalCandidate = [...candidateIds].map(id => offerings.get(id)).some(offering => offering?.resolutionStatus === 'matched' && offering.method === 'schooling' && !isMediaSchooling(offering))
    || [...offerings.values()].some(offering => offering.resolutionStatus === 'matched' && offering.courseId !== null && candidateCourseIds.has(offering.courseId) && offering.method === 'schooling' && !isMediaSchooling(offering));
  return candidates.length === 1 && !normalCandidate ? candidates[0] : undefined;
}

/**
 * Finds a Media offering only from an existing safe course identity or a
 * manual selection. Names alone never activate progress tracking.
 */
export function managedImportedMedia(rows: ImportedCourseAchievement[], records: ImportedStudyRecord[], userMeta: Record<string, ImportedCourseUserMeta>, offerings: Map<string, Offering>, alreadyOwned: ReadonlySet<string> = new Set()): ManagedImportedMedia {
  const grouped = new Map<string, ImportedStudyRecord[]>();
  for (const record of records) if (record.sourceCourseId) grouped.set(record.sourceCourseId, [...(grouped.get(record.sourceCourseId) ?? []), record]);
  const media: ImportedManagedMedia[] = [];
  const pending: ImportedMediaPending[] = [];
  const claims = new Map<string, string[]>();
  const positiveClaims = new Map<string, string[]>();
  const claim = (target: Map<string, string[]>, offering: Offering, sourceCourseId: string) => {
    const sources = target.get(offering.id) ?? [];
    sources.push(sourceCourseId);
    target.set(offering.id, sources);
  };
  for (const row of rows) {
    const meta = userMeta[row.id];
    if (meta?.lifecycleStatus !== 'in_progress') continue;
    const hasEarnedCredits = row.earnedCreditsTotal !== null && row.earnedCreditsTotal > 0;
    const group = grouped.get(row.id) ?? [];
    const selectionSource = row.selectionSource ?? (row.selectedOfferingId ? 'manual' : 'none');
    const offering = derivedMediaOffering(row, group, offerings);
    if (offering) {
      const editable = !hasEarnedCredits || alreadyOwned.has(row.id);
      if (editable) media.push({ sourceCourseId: row.id, rawName: row.rawName, meta, offering });
      claim(editable ? claims : positiveClaims, offering, row.id);
      continue;
    }
    const courseId = resolveSafeImportedCourseId(row, offerings);
    const candidates = [...new Map([...mediaCandidatesForCourse(courseId, offerings), ...candidateMedia(row, offerings)].map(candidate => [candidate.id, candidate])).values()];
    // A safe course identity alone is not proof that a schooling component
    // was Media.  Keep every unresolved automatic case visible for an
    // intentional learner confirmation, including a single Media candidate
    // that conflicts with a normal-schooling candidate.
    if (candidates.length > 0 && selectionSource !== 'manual') {
      if (!hasEarnedCredits) pending.push({ sourceCourseId: row.id, rawName: row.rawName, candidates });
      // A known possible claimant can veto ownership, but cannot enable editing.
      for (const candidate of candidates) claim(hasEarnedCredits ? positiveClaims : claims, candidate, row.id);
    }
  }
  // A single positive-credit history does not claim a separate personal plan.
  // Multiple in-progress source rows may still compete after credits arrive.
  for (const [id, sources] of positiveClaims) {
    const active = claims.get(id) ?? [];
    if (active.length + sources.length > 1) claims.set(id, [...active, ...sources]);
  }
  return { media: media.filter(entry => claims.get(entry.offering.id)?.length === 1), pending, claims };
}

/** A native media marker proves the delivery method, but never an Offering. */
export function hasImportedMediaEvidence(record: ImportedStudyRecord, row: ImportedCourseAchievement, offerings: Map<string, Offering>) {
  if (record.method !== 'schooling' || record.sourceCourseId !== row.id) return false;
  const nativeMedia = /^(?:メ|(?:前期|後期)?メディア)$/.test(record.rawTerm?.normalize('NFKC').replace(/\s/g, '') ?? '');
  const linked = row.selectedOfferingId ? offerings.get(row.selectedOfferingId) : undefined;
  return nativeMedia || (isMediaSchooling(linked) && (record.offeringId === linked?.id
    || (row.selectionSource === 'manual' && !record.rawTerm)));
}

export function independentImportedMedia(state: PlannerState, offerings: Map<string, Offering>) {
  const courses = new Map(state.importedCourseAchievements.map(row => [row.id, row]));
  return state.importedStudyRecords.flatMap(record => {
    if (record.method !== 'schooling' || !record.sourceCourseId) return [];
    const row = courses.get(record.sourceCourseId);
    if (!row) return [];
    const meta = state.importedCourseUserMeta[row.id];
    if (meta?.lifecycleStatus !== 'in_progress') return [];
    return hasImportedMediaEvidence(record, row, offerings) ? [{ row, record, meta }] : [];
  });
}

/** Reference only: current, uniquely matched common-education media.
 * Use the opening quantity, which may be smaller than the Course composition.
 * The result creates neither an enrollment nor an official allocation. */
export function commonMediaInProgressReferences(
  state: PlannerState, catalog: PlannerCatalog,
  managed: readonly ImportedManagedMedia[],
  independent: ReturnType<typeof independentImportedMedia>,
  heldOfferings: ReadonlySet<string>, heldRecords: ReadonlySet<string>,
): ReadonlyMap<string, number> {
  const result = new Map<string, number>();
  if (state.graduationProfile.curriculumApplicability !== 'current_2026' || !catalog.curriculum
    || (managed.length === 0 && independent.length === 0)) return result;

  const rows = state.importedCourseAchievements;
  const records = state.importedStudyRecords;
  const courses = new Map(catalog.curriculum.courses.map(course => [course.id, course]));
  const mappings = new Map(catalog.mappings.map(mapping => [mapping.mappingId, mapping]));
  const common = new Set(catalog.programs.filter(program => program.isCommon).map(program => program.scopeId));
  const candidates = new Map<string, string>();
  for (const entry of managed) {
    const row = rows.find(r => r.id === entry.sourceCourseId);
    if (row && entry.meta.lifecycleStatus === 'in_progress'
      && (entry.meta.plannedYear === null || entry.meta.plannedYear === catalog.academicYear)
      && row.selectedOfferingId === entry.offering.id
      && (row.selectionSource === 'manual' || row.offeringMatch === 'exact_unique')) {
      candidates.set(row.id, entry.offering.id);
    }
  }
  for (const { row, record, meta } of independent) {
    if (heldRecords.has(record.id) || meta.lifecycleStatus !== 'in_progress'
      || (meta.plannedYear !== null && meta.plannedYear !== catalog.academicYear)
      || record.yearSource !== 'source' || record.academicYear !== catalog.academicYear
      || record.date !== null || record.grade !== null || (record.credits ?? 0) !== 0
      || records.filter(r => r.sourceCourseId === row.id && r.method === 'schooling').length !== 1
      || !isNativeComponentSnapshot(record, row)) continue;
    // The aggregate's automatic candidates may describe the correspondence
    // Course. Resolve the component's media quantity from its institutional
    // identity, native method and confirmed source year, without saving a link.
    const id = exactImportedCurriculumId(row, catalog);
    const term = record.rawTerm?.normalize('NFKC').replace(/\s/g, '');
    const options = id ? catalog.offerings.filter(offering => offering.curriculumCourseId === id
      && offering.resolutionStatus === 'matched' && offering.academicYear === record.academicYear && isMediaSchooling(offering)
      && (meta.plannedTerm === null || offering.period === meta.plannedTerm)
      && (term !== '前期メディア' && term !== '後期メディア' || offering.deliveryCategory === term)
      && (row.selectionSource !== 'manual' || !row.selectedOfferingId || offering.id === row.selectedOfferingId)) : [];
    if (options.length === 1) candidates.set(row.id, options[0].id);
  }
  for (const row of rows) {
    const offeringId = candidates.get(row.id);
    if (!offeringId || heldOfferings.has(offeringId) || row.earnedCreditsTotal !== 0 || (row.schoolingCreditsTotal ?? 0) !== 0
      || (row.recognizedExemption ?? 0) !== 0 || (row.additionalEnrollment ?? 0) !== 0
      || rows.filter(r => r.id === row.id).length !== 1) continue;
    const id = exactImportedCurriculumId(row, catalog);
    const course = id ? courses.get(id) : undefined;
    const offering = catalog.offerings.find(o => o.id === offeringId);
    if (!course || course.curriculumCredits === null || course.curriculumCredits !== row.compositionCredits
      || !offering || offering.curriculumCourseId !== course.id || offering.resolutionStatus !== 'matched'
      || offering.academicYear !== catalog.academicYear || !isMediaSchooling(offering)
      || offering.credits === null || offering.credits <= 0 || offering.credits > course.curriculumCredits
      || rows.some(other => other.id !== row.id && exactImportedCurriculumId(other, catalog) === course.id)
      || course.mappingIds.length !== 1 || !offering.mappingIds.includes(course.mappingIds[0])) continue;
    const mapping = mappings.get(course.mappingIds[0]);
    if (mapping && common.has(mapping.scopeId) && mapping.curriculumCredits === course.curriculumCredits
      && (mapping.category === '保健体育' || mapping.category === '一般教育')) result.set(course.id, offering.credits);
  }
  return result;
}

/** A source-level offering change cannot identify one of several imported details. */
export function unresolvedMediaReviewDetails(
  records: ImportedStudyRecord[], rows: ImportedCourseAchievement[],
  offerings: Map<string, Offering>, reviewSourceIds: ReadonlySet<string>,
) {
  const sourceRows = new Map(rows.filter(row => reviewSourceIds.has(row.id)).map(row => [row.id, row]));
  const detailCounts = new Map<string, number>();
  for (const record of records) {
    const id = record.sourceCourseId;
    if (id && sourceRows.has(id)) detailCounts.set(id, (detailCounts.get(id) ?? 0) + 1);
  }

  return records.filter(record => {
    const id = record.sourceCourseId;
    if (!id || record.method !== 'schooling' || (detailCounts.get(id) ?? 0) < 2) return false;
    const source = sourceRows.get(id);
    if (!source || hasImportedMediaEvidence(record, source, offerings)) return false;
    const offering = record.offeringId ? offerings.get(record.offeringId) : undefined;
    // A known non-media detail does not need a media review.
    return !(record.match === 'exact_unique' && offering?.method === 'schooling'
      && offering.resolutionStatus === 'matched' && offering.academicYear === record.academicYear
      && offering.deliveryCategory && !isMediaSchooling(offering));
  });
}

/** A persisted Offering key alone never identifies an imported attempt. */
export function mediaProgressAccess(items: PlannerItem[], offerings: Map<string, Offering>, managed: ManagedImportedMedia) {
  const heldOfferingIds = new Set<string>();
  const owners = new Map<string, string | null>();
  for (const [id, sources] of managed.claims) if (sources.length > 1) heldOfferingIds.add(id);
  for (const entry of managed.media) owners.set(entry.offering.id, entry.sourceCourseId);
  for (const item of items) {
    const id = item.offeringId;
    if (!isMediaSchooling(offerings.get(id))) continue;
    const claimants = managed.claims.get(id) ?? [];
    // An existing explicit source link can represent the same owner. A pending
    // candidate, same title, same year or same Offering alone cannot do so.
    if (claimants.length > 0 && (claimants.length !== 1 || owners.get(id) === undefined ||
      item.importedSourceCourseId !== owners.get(id))) {
      heldOfferingIds.add(id);
      owners.delete(id);
    } else {
      owners.set(id, null);
    }
  }
  return { heldOfferingIds, owners };
}

/**
 * Presentation/category/Media compatibility only; graduation uses officialGraduationFacts.
 * Converts a saved grade-table row into one calculation-only earned item. A
 * row's aggregate is the only credit source: component credits are display
 * facts and never added together here.  Missing v9 aggregates stay visible
 * but deliberately do not enter calculations.
 */
export function deriveImportedAchievements(records: ImportedStudyRecord[], offerings: Map<string, Offering>, plannedItems: PlannerItem[], sourceRows: ImportedCourseAchievement[] = [], catalog?: PlannerCatalog, selectedScopeId: string | null = null): DerivedImportedAchievements {
  const groups = new Map<string, ImportedStudyRecord[]>();
  const warnings: ImportedAchievementWarning[] = [];
  for (const record of records) {
    if (!record.sourceCourseId || record.earnedCreditsTotal === undefined) {
      warnings.push({ rawName: record.rawName, reason: '旧形式の取込実績で、成績表行の修得単位が保存されていません' });
      continue;
    }
    const group = groups.get(record.sourceCourseId) ?? [];
    group.push(record); groups.set(record.sourceCourseId, group);
  }
  const rows: ImportedCourseAchievement[] = sourceRows.length ? sourceRows : [...groups.entries()].map(([id, group]) => {
    const first = group[0]; return { id, fingerprint: `legacy:${id}`, source: 'hosei_import' as const, rawName: first.rawName, categoryRaw: null, capturedAt: first.capturedAt ?? '', earnedCreditsTotal: first.earnedCreditsTotal ?? null, schoolingCreditsTotal: first.schoolingCreditsTotal ?? null, compositionCredits: first.compositionCredits ?? null, recognizedExemption: first.recognizedExemption ?? null, additionalEnrollment: first.additionalEnrollment ?? null, academicYear: first.academicYear, yearSource: first.yearSource, courseId: null, selectedOfferingId: null, selectionSource: 'none' as const, match: first.match, candidateOfferingIds: [] };
  });
  const plannerItems = plannerItemsWithoutOfficialEarned(plannedItems, offerings, rows, catalog);
  const items: PlannerItem[] = [], derivedOfferings: Offering[] = [], categoryItems: PlannerItem[] = [], categoryOfferings: Offering[] = [], media: ImportedMediaAchievement[] = [], mediaPending: ImportedMediaPending[] = [], unclassified: ImportedCourseAchievement[] = [], categoryOverrides = new Map<string, CreditCategory>();
  for (const row of rows) {
    const selectionSource = row.selectionSource ?? (row.selectedOfferingId ? 'manual' : 'none');
    const group = groups.get(row.id) ?? [];
    const earned = row.earnedCreditsTotal;
    if (earned === null || earned <= 0) continue;
    // A row-level choice is an explicit correction and therefore overrides its
    // detail records, which can legitimately point at separate components.
    const category = categoryFromImportRaw(row.categoryRaw);
    const linked = (selectionSource === 'manual' && row.selectedOfferingId ? [row.selectedOfferingId] : row.selectedOfferingId ? [row.selectedOfferingId, ...group.map(record => record.offeringId)] : group.map(record => record.offeringId)).flatMap(id => id ? [offerings.get(id)] : []).filter((offering): offering is Offering => offering !== undefined);
    // A v13 repair may establish a course identity without guessing a single
    // offering. This legacy path remains for category/Media presentation only;
    // it is not an institutional identity gate for graduation.
    const rowCandidates = row.courseId ? [...offerings.values()].filter(offering => offering.courseId === row.courseId && offering.resolutionStatus === 'matched') : [];
    const mappingCandidates = [...linked, ...rowCandidates];
    const courseIds = new Set(mappingCandidates.filter(offering => offering.resolutionStatus === 'matched' && offering.courseId !== null).map(offering => offering.courseId!));
    const baseCandidates = catalog && selectedScopeId ? matchedNameOfferings(row.rawName, catalog) : [];
    const commonScopes = new Set(catalog?.programs.filter(program => program.isCommon).map(program => program.scopeId) ?? []);
    const mappings = new Map((catalog?.mappings ?? []).map(mapping => [mapping.mappingId, mapping]));
    const candidateCategories = new Set(baseCandidates.flatMap(offering => offering.mappingIds.map(id => mappings.get(id)).filter((mapping): mapping is NonNullable<typeof mapping> => mapping !== undefined).filter(mapping => mapping.scopeId === selectedScopeId || commonScopes.has(mapping.scopeId)).map(mapping => mapping.category === '一般教育' && mapping.field ? `一般教育：${mapping.field}` : mapping.category)).filter((value): value is CreditCategory => ['一般教育：人文', '一般教育：社会', '一般教育：自然', '一般教育：その他', '外国語', '保健体育', '専門教育'].includes(value)));
    const fallbackCategory = !category && baseCandidates.length > 0 && candidateCategories.size === 1 ? [...candidateCategories][0] : null;
    if (courseIds.size !== 1) {
      const categoryToUse = category ?? fallbackCategory;
      if (categoryToUse) {
        const id = `imported-category:${row.id}`;
        const virtual: Offering = { id, courseId: null, academicYear: 2026, name: row.rawName, method: 'correspondence', subjectCode: null, classCode: null, credits: earned, deliveryCategory: null, period: null, faculty: null, department: null, eligibleYears: null, resolutionStatus: 'manual_review', mappingIds: [], source: { url: null, page: null } };
        categoryItems.push({ offeringId: id, status: 'earned', plannedYear: row.academicYear, plannedTerm: null, studyYear: null, earnedOrder: null }); categoryOfferings.push(virtual); categoryOverrides.set(id, categoryToUse);
      } else { warnings.push({ rawName: row.rawName, reason: baseCandidates.length ? '候補の所属区分が一致しないため手動確認が必要です' : linked.length ? '照合先の科目identityまたはカリキュラム対応を一意に確定できません' : '名称候補がありません' }); unclassified.push(row); }
      const schoolingEvidence = group.some(record => record.method === 'schooling') || (row.schoolingCreditsTotal !== null && row.schoolingCreditsTotal > 0);
      if (schoolingEvidence && selectionSource !== 'manual') { const candidates = baseCandidates.filter(isMediaSchooling); if (candidates.length) mediaPending.push({ sourceCourseId: row.id, rawName: row.rawName, candidates }); }
      continue;
    }
    const courseId = [...courseIds][0];
    const curriculumId = catalog ? exactImportedCurriculumId(row, catalog) : null;
    const sameCourseEarned = plannerItems.some(item => item.status === 'earned' && (curriculumId
      ? offerings.get(item.offeringId)?.curriculumCourseId === curriculumId
      : offerings.get(item.offeringId)?.courseId === courseId));
    if (sameCourseEarned) { warnings.push({ rawName: row.rawName, reason: '履修計画の修得済み科目と同一identityのため、二重計上を避けて算入しません' }); continue; }
    const template = mappingCandidates.find(offering => offering.courseId === courseId && offering.resolutionStatus === 'matched');
    if (!template || template.credits === null) { warnings.push({ rawName: row.rawName, reason: '照合先の単位数またはカリキュラム対応が不明です' }); if (!category) unclassified.push(row); continue; }
    const schooling = row.schoolingCreditsTotal ?? null;
    // Only an all-schooling completion can safely claim schooling credit from
    // a single aggregate item. Mixed rows remain ordinary earned credit.
    const method = schooling === earned && template.method === 'schooling' ? 'schooling' : 'correspondence';
    const virtual: Offering = { ...template, id: `imported:${row.id}`, credits: earned, method };
    if (category) {
      const id = `imported-category:${row.id}`;
      const categoryVirtual: Offering = { id, courseId: null, academicYear: 2026, name: row.rawName, method: 'correspondence', subjectCode: null, classCode: null, credits: earned, deliveryCategory: null, period: null, faculty: null, department: null, eligibleYears: null, resolutionStatus: 'manual_review', mappingIds: [], source: { url: null, page: null } };
      categoryItems.push({ offeringId: id, status: 'earned', plannedYear: row.academicYear, plannedTerm: null, studyYear: null, earnedOrder: null }); categoryOfferings.push(categoryVirtual); categoryOverrides.set(id, category);
    }
    items.push({ offeringId: virtual.id, status: 'earned', plannedYear: row.academicYear, plannedTerm: group.find(record => record.method === 'schooling')?.term ?? null, studyYear: null, earnedOrder: null });
    derivedOfferings.push(virtual);
    if (!category) categoryItems.push(items.at(-1)!);
    if (!category) categoryOfferings.push(virtual);
    const manuallyLinked = selectionSource === 'manual' && row.selectedOfferingId ? offerings.get(row.selectedOfferingId) : undefined;
    const legacyExplicitMedia = sourceRows.length === 0 && group.length === 1 ? linked.find(isMediaSchooling) : undefined;
    const mediaOffering = mediaOfferingFor(group, manuallyLinked ?? legacyExplicitMedia, courseId, offerings);
    if (mediaOffering) media.push({ sourceCourseId: row.id, rawName: row.rawName, academicYear: row.academicYear, term: group.find(record => record.method === 'schooling')?.term ?? null, earnedCreditsTotal: earned, schoolingCreditsTotal: schooling, records: group, offering: mediaOffering });
    else if ((group.some(record => record.method === 'schooling') || (schooling !== null && schooling > 0 && group.length === 0)) && selectionSource !== 'manual') {
      const candidates = [...offerings.values()].filter(offering => offering.courseId === courseId && isMediaSchooling(offering));
      if (candidates.length) mediaPending.push({ sourceCourseId: row.id, rawName: row.rawName, candidates });
    }
  }
  return { plannerItems, items, offerings: derivedOfferings, categoryItems, categoryOfferings, warnings, media, mediaPending, unclassified, classifiedCredits: items.reduce((sum, item) => sum + (derivedOfferings.find(offering => offering.id === item.offeringId)?.credits ?? 0), 0), categoryOverrides };
}
