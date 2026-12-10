import { effectiveRecognitionForAdmission } from './graduationProfile';
import { academicYearFromDate, isNativeComponentSnapshot, schoolingAcademicYear, sourceEvidence, type ImportedCourseAchievement, type ImportedStudyRecord } from '../gradeImport/gradeImportApply';
import type { CurriculumCourse, GraduationProfile, Mapping, PlannerCatalog } from '../plannerCatalog';
import { exactImportedCurriculumId } from './officialCourseCredits';
import { REPEATABLE_CREDIT_RULES } from './repeatableRules';
import { LAW_SCHOOLING_EXCLUDED_CANONICAL_NAMES_2026 } from './graduationSources';
import { resolveRecognizedProfessionalCurriculumIdentity } from './recognizedProfessionalIdentity';
import { officialCandidateMappings } from './unresolvedOfficialImpact';
import { deriveOfficialRepeatableEvidence, officialRepeatableAggregateDiagnostics, officialRepeatableRule, officialRepeatableSourceSignature, type OfficialRepeatableEvidence } from './officialRepeatableEvidence';
import { geographyDestinationCourse, geographyDestinationMapping } from './geographyAllocationEvidence';

export type OfficialUnknownReason = 'curriculum_identity_unresolved' | 'mapping_not_found' | 'mapping_conflict'
  | 'duplicate_official_rows' | 'metadata_unknown' | 'special_rule_evidence_required' | 'out_of_scope';
/** Calculation-only projection; never persisted or inferred from annual Offerings. */
export type OfficialMethodEvidence = {
  media: 'confirmed' | 'unknown' | 'conflict';
  allEarnedCreditsAreMedia: boolean;
  recordIds: string[];
  rawTerms: string[];
};
export type OfficialGraduationFact = {
  sourceRowIds: string[];
  curriculumCourseId: string | null;
  canonicalName: string | null;
  /** Conflicting rows retain their individual aggregates here; never sum/max snapshots. */
  sourceRows: Array<{ id: string; earnedCreditsTotal: number | null; compositionCredits: number | null; schoolingCreditsTotal: number | null }>;
  earnedCreditsTotal: number | null;
  compositionCredits: number | null;
  schoolingEvidence: { credits: number | null; source: 'official_row' | 'media_earned' | 'unknown'; recordIds: string[] };
  methodEvidence: OfficialMethodEvidence;
  candidateMappingIds: string[];
  allocation: { kind: 'unique' | 'equivalent'; mappingIds: string[] }
    | { kind: 'unknown' | 'out_of_scope'; reason: OfficialUnknownReason };
  diagnostics: string[];
  repeatableEvidence?: OfficialRepeatableEvidence;
  englishSchoolingEvidence?: { verifiedSourceCredits: number; countableCredits: number; unresolved: boolean };
};
/** Final, exclusive allocation input. No annual Offering or PlannerItem is synthesized. */
export type OfficialAllocationInput = {
  fact: OfficialGraduationFact;
  mapping: Mapping;
  credits: number;
  completedCredits: number;
  schoolingCredits: number | null;
};
export type DerivedOfficialGraduationFacts = {
  facts: OfficialGraduationFact[];
  allocations: OfficialAllocationInput[];
};

/** Credit semantics come from retained source rows, never a duplicate group's null aggregate.
 * This classifies evidence only; it does not resolve or combine official aggregates.
 */
export function officialFactCreditState(fact: Pick<OfficialGraduationFact, 'sourceRows'> & Partial<Pick<OfficialGraduationFact, 'diagnostics'>>) {
  const conflict = fact.diagnostics?.includes('repeatable_aggregate_conflict')
    || fact.diagnostics?.includes('repeatable_source_conflict')
    || fact.diagnostics?.includes('english_schooling_evidence_conflict');
  return {
    allZero: !conflict && fact.sourceRows.length > 0 && fact.sourceRows.every(row => row.earnedCreditsTotal === 0),
    hasPositive: fact.sourceRows.some(row => row.earnedCreditsTotal !== null && row.earnedCreditsTotal > 0),
    hasUnknown: Boolean(conflict) || fact.sourceRows.some(row => row.earnedCreditsTotal === null),
  };
}

const validCredits = (value: number | null): value is number => value !== null && Number.isFinite(value) && value >= 0;
const baseName = (name: string) => name.normalize('NFKC').replace(/[（(［[].*$/, '');

export function deriveMethodEvidence(row: ImportedCourseAchievement, records: ImportedStudyRecord[]): OfficialMethodEvidence {
  // importPreview creates correspondence records only with source evidence, except
  // its explicitly fingerprinted course-only compatibility row. Inferred years,
  // editable terms and annual matches do not turn that fallback into evidence.
  const linked = records.filter(r => r.source === 'hosei_import' && r.sourceCourseId === row.id);
  const substantive = linked.filter(r => !(r.method === 'correspondence'
    && r.fingerprint.startsWith('course-only:')
    && !r.rawYear && !r.rawTerm && !r.date && r.credits == null && !r.grade && !r.examGrade
    && !r.reports?.some(report => report.raw.trim() !== '' || report.status !== 'none' || report.date !== null)));
  // 2026 shiori, printed p.133 / PDF p.135: メ＝メディア. No synonyms.
  const isMedia = (r: ImportedStudyRecord) => r.method === 'schooling' && r.rawTerm?.normalize('NFKC').trim() === 'メ';
  const media = substantive.some(isMedia)
    ? substantive.every(isMedia) ? 'confirmed' : 'conflict'
    : 'unknown';
  return {
    media,
    // The official aggregate is the only credit budget. Components are never summed.
    allEarnedCreditsAreMedia: media === 'confirmed' && validCredits(row.earnedCreditsTotal) && row.earnedCreditsTotal > 0,
    recordIds: [...new Set(substantive.map(r => r.id))].sort(),
    rawTerms: [...new Set(substantive.flatMap(r => r.rawTerm == null ? [] : [r.rawTerm]))].sort(),
  };
}

export function specialOfficialCourse(name: string, department: string | null, mapping: Mapping): boolean {
  // p.54 lists this fixed T4 Course as a human-geography required elective.
  // Its parenthesized descriptor is part of the Course identity, not an S2
  // attempt of the separate 人文地理学特講 family on p.55.
  if (department === '地理学科' && name === '人文地理学特講（地域・産業・生活）'
    && mapping.mappingId === '6c7dc42c-bd35-47df-9bc2-4b6f6da77e95'
    && mapping.scopeId === '4d450b06-fb99-4bf2-a769-fe5f68dd337a'
    && mapping.category === '専門教育' && mapping.field === '人文地理の分野'
    && mapping.requirementType === '選択必修' && mapping.curriculumCredits === 4
    && !mapping.schoolingOnly && !mapping.mediaOnly) return false;
  const base = baseName(name);
  return base === '卒業論文' || base === '基礎特講' || base === '書道実技'
    || geographyDestinationMapping(mapping)
    || /旧課程|旧カリキュラム/.test(name)
    || mapping.requirementType === '公開科目' || /公開科目/.test(name)
    || REPEATABLE_CREDIT_RULES.some(([d, family]) => d === department && (base === family || base.replace(/[0-9]+$/, '') === family))
    || (department === '史学科' && /^(史学演習|歴史資料学|日本史概説|東洋史概説|西洋史概説|考古学|史学概論)/.test(base))
    || (department === '地理学科' && /^(現地研究|地誌学特講|人文地理学演習|自然地理学演習|人文地理学特講|自然地理学特講)/.test(base));
}

/** H60 only: exact identity, duplicate and mapping checks precede this exception. */
function isSafeHistoryIntroductionCompletion(
  course: CurriculumCourse, mapping: Mapping, row: ImportedCourseAchievement,
  department: string | null, catalog: PlannerCatalog, profile?: GraduationProfile,
): boolean {
  return department === '史学科' && course.canonicalName === '史学概論'
    && catalog.curriculum?.source === 'official_curriculum_mappings_2026'
    && profile?.curriculumApplicability === 'current_2026'
    && mapping.department === '史学科' && mapping.category === '専門教育'
    && mapping.requirementType === '必修' && mapping.field === null
    && !mapping.schoolingOnly && !mapping.mediaOnly && mapping.curriculumCredits === 4
    && course.curriculumCredits === 4 && row.compositionCredits === 4
    && row.earnedCreditsTotal === 4 && row.schoolingCreditsTotal === 0
    && (row.recognizedExemption === null || row.recognizedExemption === 0)
    && (row.additionalEnrollment === null || row.additionalEnrollment === 0);
}

/** H57 only: a completed official aggregate proves the existing S>=1 rule. */
function isSafeCalligraphyPracticumCompletion(
  course: CurriculumCourse, mapping: Mapping, row: ImportedCourseAchievement,
  catalog: PlannerCatalog, profile?: GraduationProfile,
): boolean {
  return course.canonicalName === '書道実技'
    && catalog.curriculum?.source === 'official_curriculum_mappings_2026'
    && profile?.curriculumApplicability === 'current_2026'
    && course.curriculumCredits === 2 && mapping.curriculumCredits === 2
    && row.compositionCredits === 2 && row.earnedCreditsTotal === 2
    && (row.schoolingCreditsTotal === 1 || row.schoolingCreditsTotal === 2)
    && !mapping.schoolingOnly && !mapping.mediaOnly
    && (row.recognizedExemption === null || row.recognizedExemption === 0)
    && (row.additionalEnrollment === null || row.additionalEnrollment === 0);
}

/** H12 only. The separate special-course and recognition guards still apply. */
function isSafeLawPartialSchooling(
  course: CurriculumCourse, mapping: Mapping, row: ImportedCourseAchievement,
  department: string | null, catalog: PlannerCatalog, profile?: GraduationProfile,
): boolean {
  return department === '法律学科'
    && catalog.curriculum?.source === 'official_curriculum_mappings_2026'
    && profile?.curriculumApplicability === 'current_2026'
    && ['選択必修', '選択'].includes(mapping.requirementType ?? '')
    && course.curriculumCredits === 4 && mapping.curriculumCredits === 4
    && row.compositionCredits === 4 && row.earnedCreditsTotal === 2 && row.schoolingCreditsTotal === 2
    && !mapping.schoolingOnly && !mapping.mediaOnly
    && (row.recognizedExemption === null || row.recognizedExemption === 0)
    && (row.additionalEnrollment === null || row.additionalEnrollment === 0);
}

const englishSchoolingMappingId = '740cce61-61ab-48bb-ad52-5a404b4940b8';
const nativeSchoolingTerms = new Set(['春', '夏', '秋', '冬', '地', '週', '通', 'ゴ', 'メ']);
const mediaEnglishDeliveries = new Set(['前期メディア', '後期メディア']);

const passingEnglishGrades = new Set(['S', 'A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-']);
const englishDeliveryTerms: Readonly<Record<string, string>> = { 春: '春期', 夏: '夏期', 秋: '秋期', 冬: '冬期' };
const regularEnglishDeliveries = new Set(Object.values(englishDeliveryTerms));

type EnglishSlot = {
  index: number;
  year: number | null;
  term: string;
  date: string | null;
  kind: 'unawarded' | 'award' | 'uncertain';
  opening: string | null;
};

function englishOpeningEvidence(
  row: ImportedCourseAchievement, year: number | null, term: string, catalog: PlannerCatalog, courseId: string,
) {
  const normalizeTitle = (name: string) => name.normalize('NFKC').replace(/\s/g, '');
  const title = normalizeTitle(row.rawName);
  const media = term === 'メ'; // shiori p.133: delivery, without a semester.
  const pinned = catalog.offerings.filter(offering => offering.curriculumCourseId === courseId
    && offering.method === 'schooling' && offering.resolutionStatus === 'matched' && offering.credits === 1
    && offering.mappingIds.includes(englishSchoolingMappingId) && offering.subjectCode && offering.classCode);
  const isMedia = (delivery: string | null) => delivery !== null && mediaEnglishDeliveries.has(delivery);
  const exactTitles = pinned.filter(offering => normalizeTitle(offering.name) === title);
  const methodConflict = nativeSchoolingTerms.has(term) && exactTitles.length > 0
    && exactTitles.every(offering => isMedia(offering.deliveryCategory) !== media);
  // Only the exact, unique formal title for the source year can contradict a
  // comparable period. A shortened name or a current opening in a different year cannot.
  const exactInSourceYear = exactTitles.filter(offering => offering.academicYear === year);
  const namedDelivery = exactInSourceYear.length === 1 ? exactInSourceYear[0].deliveryCategory : null;
  const slotDelivery = englishDeliveryTerms[term];
  const periodConflict = namedDelivery !== null && regularEnglishDeliveries.has(namedDelivery)
    && slotDelivery !== undefined && namedDelivery !== slotDelivery;
  // The shorthand メ and the award date cannot identify first or second term.
  // An exact, unique class in this source year can disambiguate the two.
  const openings = pinned.filter(offering => {
    const offeringTitle = normalizeTitle(offering.name);
    return offering.academicYear === year
      && (media ? isMedia(offering.deliveryCategory) : offering.deliveryCategory === slotDelivery)
      && (offeringTitle === title || offeringTitle.split('(')[0] === title);
  });
  return {
    opening: openings.length === 1 ? JSON.stringify([openings[0].subjectCode, openings[0].classCode]) : null,
    openingConflict: methodConflict || periodConflict,
  };
}

function englishSlotDate(value: string): string | null {
  const parts = /^(\d{2}|\d{4})[/.年](\d{1,2})[/.月](\d{1,2})日?$/.exec(value);
  if (!parts) return null;
  const year = parts[1].length === 2 ? '20' + parts[1] : parts[1];
  const date = [year, parts[2].padStart(2, '0'), parts[3].padStart(2, '0')].join('-');
  const parsed = new Date(date + 'T00:00:00Z');
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

function englishRowEvidence(
  row: ImportedCourseAchievement, records: ImportedStudyRecord[], catalog: PlannerCatalog, courseId: string,
) {
  const evidence = sourceEvidence(row);
  const slots: EnglishSlot[] = [];
  for (const [index, fields] of (evidence?.[3] ?? []).entries()) {
    if (!fields.some(field => field.trim())) continue;
    const [rawYear, rawTerm, date, amount, grade] = fields.map(field => field.trim());
    const year = schoolingAcademicYear(rawYear);
    const term = rawTerm.normalize('NFKC');
    const quantity = /^\d+(?:\.\d+)?$/.test(amount) ? Number(amount) : null;
    const zero = amount === '' || quantity === 0;
    const validatedDate = englishSlotDate(date);
    let kind: EnglishSlot['kind'] = 'uncertain';
    if (zero && ((!date && !grade) || (validatedDate && grade === 'D'))) kind = 'unawarded';
    const { opening, openingConflict } = kind === 'unawarded'
      ? { opening: null, openingConflict: false } : englishOpeningEvidence(row, year, term, catalog, courseId);
    if (year !== null && nativeSchoolingTerms.has(term) && quantity === 1 && !openingConflict
      && validatedDate && academicYearFromDate(validatedDate) === year && passingEnglishGrades.has(grade)) kind = 'award';
    slots.push({ index, year, term, date: validatedDate, kind, opening });
  }
  const earned = row.earnedCreditsTotal;
  const awards = slots.filter(slot => slot.kind === 'award');
  const eligible = evidence !== null && slots.length > 0 && earned !== null && earned === row.schoolingCreditsTotal
    && earned === awards.length && !slots.some(slot => slot.kind === 'uncertain')
    && (row.compositionCredits === null || row.compositionCredits === 1)
    && (row.recognizedExemption ?? 0) === 0 && (row.additionalEnrollment ?? 0) === 0
    && evidence[4].every(([raw, status, date]) => raw === '' && status === 'none' && date === null)
    && evidence[5].every(field => field === '' || field === false);

  const selected = new Set<number>();
  let projectionMismatch = false;
  for (const record of records) {
    if (record.sourceCourseId !== row.id) continue;
    if (record.source !== 'hosei_import' || record.method !== 'schooling' || !isNativeComponentSnapshot(record, row)) {
      projectionMismatch = true;
      continue;
    }
    const sourceYear = schoolingAcademicYear(record.rawYear);
    if (sourceYear === null) continue;
    if (record.yearSource !== 'source' || record.academicYear !== sourceYear) {
      projectionMismatch = true;
      continue;
    }
    selected.add(Number(record.fingerprint.at(-1)));
  }
  return { slots, awards, eligible, selected, projectionMismatch };
}

function samePossibleEnglishAttendance(left: EnglishSlot, right: EnglishSlot): boolean {
  if (left.year !== null && right.year !== null && left.year !== right.year) return false;
  const distinctOpenings = left.opening !== null && right.opening !== null && left.opening !== right.opening;
  if (left.date !== null && left.date === right.date) return !distinctOpenings;
  if (nativeSchoolingTerms.has(left.term) && nativeSchoolingTerms.has(right.term) && left.term !== right.term) return false;
  return !distinctOpenings;
}

/** Source slots constrain eligibility and duplicate claims before selected
 * details are considered. Unawarded registrations do not claim an award. */
function englishSchoolingEvidence(
  rows: ImportedCourseAchievement[], records: ImportedStudyRecord[], catalog: PlannerCatalog, courseId: string,
) {
  const rowEvidence = rows.map(row => englishRowEvidence(row, records, catalog, courseId));
  const claims = rowEvidence.flatMap(proof => proof.slots.filter(slot => slot.kind !== 'unawarded'));
  const undisputed = rowEvidence.flatMap(proof => proof.eligible
    ? proof.awards.filter(award => !claims.some(other => other !== award && samePossibleEnglishAttendance(award, other)))
      .map(award => ({ selected: proof.selected.has(award.index) }))
    : []);
  const verifiedSourceCredits = undisputed.length;
  const selectedCredits = undisputed.filter(award => award.selected).length;
  // p.45 excludes the excess, without invalidating the first four proven S.
  const countableCredits = Math.min(4, selectedCredits);
  const unresolved = selectedCredits !== claims.length || rowEvidence.some(proof => !proof.eligible || proof.projectionMismatch);
  return { verifiedSourceCredits, countableCredits, unresolved };
}

/** Course.mappingIds is authoritative. scopeIds is diagnostic only. */
export function deriveOfficialGraduationFacts(
  rows: ImportedCourseAchievement[], records: ImportedStudyRecord[], catalog: PlannerCatalog,
  selectedScopeId: string, profile?: GraduationProfile,
): DerivedOfficialGraduationFacts {
  if (profile) profile = { ...profile, recognizedCredits: effectiveRecognitionForAdmission(profile) };
  const common = new Set(catalog.programs.filter(p => p.isCommon).map(p => p.scopeId));
  const department = catalog.programs.find(p => p.scopeId === selectedScopeId)?.department ?? null;
  const mappings = new Map(catalog.mappings.map(m => [m.mappingId, m]));
  const courses = new Map(catalog.curriculum?.courses.map(c => [c.id, c]) ?? []);
  const recognitionIdentities = (profile?.recognizedCredits.professionalCourses ?? [])
    .map(row => resolveRecognizedProfessionalCurriculumIdentity(row, catalog));
  const groups = new Map<string, ImportedCourseAchievement[]>();
  // F1: detect evidence conflicts on the ORIGINAL set, before selecting any
  // calculation representative. Persisted rows and their order remain untouched.
  const copiesById = new Map<string, ImportedCourseAchievement[]>();
  for (const row of rows) copiesById.set(row.id, [...(copiesById.get(row.id) ?? []), row]);
  // One official source ID cannot supply both a Geography source Course and
  // its destination. Keep both claims visible before representative selection
  // so reversing raw rows cannot choose which side receives the award.
  const geographyClaimConflicts = new Set([...copiesById].filter(([, copies]) => {
    if (new Set(copies.map(r => exactImportedCurriculumId(r, catalog))).size < 2) return false;
    return copies.some(r => {
      const course = courses.get(exactImportedCurriculumId(r, catalog) ?? '');
      return course?.mappingIds.some(id => {
        const mapping = mappings.get(id);
        return mapping && geographyDestinationCourse(course, mapping);
      });
    });
  }).map(([id]) => id));
  const conflictingIds = new Set([...copiesById].filter(([, copies]) =>
    new Set(copies.map(officialRepeatableSourceSignature)).size > 1).map(([id]) => id));
  const representatives = [...copiesById].flatMap(([sourceId, copies]) => {
    if (geographyClaimConflicts.has(sourceId)) return [...new Map(copies
      .slice().sort((a, b) => officialRepeatableSourceSignature(a).localeCompare(officialRepeatableSourceSignature(b)))
      .map(r => [exactImportedCurriculumId(r, catalog), r])).values()];
    const nativeRepeats = copies.filter(row => {
      const course = courses.get(exactImportedCurriculumId(row, catalog) ?? '');
      return course && sourceEvidence(row) !== null && officialRepeatableRule(department, course);
    });
    // Restrict the new representative policy to this Issue's native repeat path.
    if (!nativeRepeats.length) return [copies[copies.length - 1]];
    return [nativeRepeats.sort((a, b) => officialRepeatableSourceSignature(a).localeCompare(officialRepeatableSourceSignature(b)))[0]];
  });
  for (const row of representatives.sort((a, b) => a.id.localeCompare(b.id))) {
    const id = exactImportedCurriculumId(row, catalog);
    const key = id ? `course:${id}` : `row:${row.id}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const facts: OfficialGraduationFact[] = [], allocations: OfficialAllocationInput[] = [];
  for (const group of groups.values()) {
    const row = group[0], id = exactImportedCurriculumId(row, catalog), course = id ? courses.get(id) : undefined;
    const englishSchooling = course?.mappingIds.length === 1 && course.mappingIds[0] === englishSchoolingMappingId
      && catalog.curriculum?.source === 'official_curriculum_mappings_2026' && profile?.curriculumApplicability === 'current_2026';
    const sourceRowIds = group.map(r => r.id);
    const originalGroup = sourceRowIds.flatMap(id => copiesById.get(id) ?? []);
    const repeatable = course && originalGroup.some(r => sourceEvidence(r) !== null) && officialRepeatableRule(department, course);
    const identityConflict = repeatable && originalGroup.some(r => exactImportedCurriculumId(r, catalog) !== id);
    // Exact evidence copies collapse. Competing copies retain every authority
    // tuple in the calculation fact; no aggregate is selected by input order.
    const retained = repeatable || englishSchooling ? [...new Map(originalGroup.map(r => [`${r.id}:${officialRepeatableSourceSignature(r)}`, r])).values()]
      .sort((a, b) => a.id.localeCompare(b.id) || officialRepeatableSourceSignature(a).localeCompare(officialRepeatableSourceSignature(b))) : group;
    const candidates = course ? [...new Set(course.mappingIds)].flatMap(id => mappings.get(id) ?? [])
      .filter(m => m.scopeId === selectedScopeId || common.has(m.scopeId)).sort((a, b) => a.mappingId.localeCompare(b.mappingId)) : [];
    const fact: OfficialGraduationFact = {
      sourceRowIds, curriculumCourseId: identityConflict ? null : id, canonicalName: identityConflict ? null : course?.canonicalName ?? null,
      sourceRows: retained.map(r => ({ id: r.id, earnedCreditsTotal: r.earnedCreditsTotal, compositionCredits: r.compositionCredits, schoolingCreditsTotal: r.schoolingCreditsTotal })),
      earnedCreditsTotal: retained.length === 1 ? row.earnedCreditsTotal : null,
      compositionCredits: retained.length === 1 ? row.compositionCredits : null,
      schoolingEvidence: { credits: retained.length === 1 ? row.schoolingCreditsTotal : null,
        source: retained.length === 1 && row.schoolingCreditsTotal !== null ? 'official_row' : 'unknown',
        recordIds: [...new Set(records.filter(r => sourceRowIds.includes(r.sourceCourseId ?? '') && r.method === 'schooling').map(r => r.id))].sort() },
      methodEvidence: { media: 'unknown', allEarnedCreditsAreMedia: false, recordIds: [], rawTerms: [] },
      candidateMappingIds: candidates.map(m => m.mappingId),
      allocation: { kind: 'unknown', reason: 'curriculum_identity_unresolved' },
      diagnostics: repeatable && sourceRowIds.some(id => conflictingIds.has(id)) ? ['repeatable_source_conflict'] : [],
    };
    facts.push(fact);
    const hold = (reason: OfficialUnknownReason, detail?: string) => {
      fact.allocation = { kind: reason === 'out_of_scope' ? 'out_of_scope' : 'unknown', reason };
      fact.diagnostics.push(reason, ...(detail ? [detail] : []));
    };
    if (!course) { hold('curriculum_identity_unresolved'); continue; }
    // Opaque legacy fingerprints keep the existing conservative path. Only a
    // retained native snapshot can enter the new evidence-specific projection.
    const repeatableRows = repeatable ? originalGroup : [];
    // R1/R2: metadata/Mapping holds cannot erase known native aggregate conflicts.
    if (repeatable) fact.diagnostics.push(...officialRepeatableAggregateDiagnostics(repeatableRows, course, catalog, records));
    if (identityConflict) { hold('curriculum_identity_unresolved'); continue; }
    if (sourceRowIds.some(id => geographyClaimConflicts.has(id))) {
      hold('duplicate_official_rows', 'geography_source_claim_conflict'); continue;
    }
    if (group.length > 1 && !repeatable && !englishSchooling) {
      hold('duplicate_official_rows', 'conflicting_source_rows'); continue;
    }
    if (course.scopeIds.slice().sort().join() !== [...new Set(course.mappingIds.flatMap(id => mappings.get(id)?.scopeId ?? []))].sort().join()) fact.diagnostics.push('scope_ids_differ_from_mapping_scopes');
    if (!course.mappingIds.length || course.mappingIds.some(id => !mappings.has(id))) { hold('mapping_not_found'); continue; }
    if (!candidates.length) { hold('out_of_scope'); continue; }
    const signature = (m: Mapping) => JSON.stringify([common.has(m.scopeId) ? 'common' : 'selected_program', m.category, m.field, m.requirementType, m.curriculumCredits, m.schoolingOnly, m.mediaOnly]);
    if (new Set(candidates.map(signature)).size !== 1) { hold('mapping_conflict'); continue; }
    // Selecting a descriptor is safe only AFTER proving every edge has the identical allocation signature.
    const mapping = candidates[0];
    if (repeatable) {
      const proof = deriveOfficialRepeatableEvidence(repeatableRows, records, course, mapping, catalog, profile);
      if (proof.kind === 'held') {
        hold('special_rule_evidence_required');
        fact.diagnostics.push(...proof.diagnostics.filter(code => !fact.diagnostics.includes(code)));
        continue;
      }
      fact.repeatableEvidence = proof.evidence;
      fact.allocation = { kind: candidates.length === 1 ? 'unique' : 'equivalent', mappingIds: fact.candidateMappingIds.slice() };
      // Keep every source aggregate (and the multi-row null) intact. The capped
      // calculation budget is separate from the independently verified total.
      allocations.push({ fact, mapping: { ...mapping }, credits: proof.evidence.countedCredits,
        completedCredits: proof.evidence.countedCredits, schoolingCredits: proof.evidence.countedCredits });
      continue;
    }
    if (englishSchooling) {
      const eligibleMapping = common.has(mapping.scopeId) && mapping.category === '外国語' && mapping.field === '英語'
        && mapping.schoolingOnly && !mapping.mediaOnly && course.curriculumCredits === 1 && mapping.curriculumCredits === 1;
      if (!eligibleMapping || sourceRowIds.some(id => conflictingIds.has(id))) {
        hold('special_rule_evidence_required', 'english_schooling_evidence_conflict');
        continue;
      }
      const evidence = englishSchoolingEvidence(group, records, catalog, course.id);
      fact.englishSchoolingEvidence = evidence;
      if (evidence.unresolved) {
        // Known increments may be allocated while unresolved source amounts
        // still inform the existing graduation-requirement warning layer.
        hold('special_rule_evidence_required', 'english_schooling_evidence_conflict');
      } else {
        fact.allocation = { kind: 'unique', mappingIds: [mapping.mappingId] };
      }
      const credits = evidence.countableCredits;
      if (credits > 0 || !evidence.unresolved) {
        const awardedFact: OfficialGraduationFact = evidence.unresolved
          ? { ...fact, allocation: { kind: 'unique', mappingIds: [mapping.mappingId] } }
          : fact;
        allocations.push({ fact: awardedFact, mapping: { ...mapping }, credits, completedCredits: credits, schoolingCredits: credits });
      }
      continue;
    }
    const composition = course.curriculumCredits;
    if (!validCredits(row.earnedCreditsTotal) || !validCredits(composition) || composition === 0
      || mapping.curriculumCredits !== composition || (row.compositionCredits !== null && row.compositionCredits !== composition)) {
      hold('metadata_unknown', 'composition_or_earned_credits_unknown'); continue;
    }
    fact.compositionCredits = composition;
    const commonBucket = common.has(mapping.scopeId) && (mapping.category === '一般教育' && ['人文', '社会', '自然', 'その他'].includes(mapping.field ?? '')
      || mapping.category === '外国語' && ['英語', '独語', '仏語'].includes(mapping.field ?? '')
      || mapping.category === '保健体育' && /^(健康・スポーツ科学概論|スポーツ総合演習)/.test(course.canonicalName));
    const professionalBucket = mapping.scopeId === selectedScopeId && mapping.category === '専門教育'
      && ['必修', '選択必修', '選択'].includes(mapping.requirementType ?? '');
    if (!commonBucket && !professionalBucket) { hold('special_rule_evidence_required', 'unsupported_basic_bucket'); continue; }
    const safeHistoryIntroduction = professionalBucket
      && isSafeHistoryIntroductionCompletion(course, mapping, row, department, catalog, profile);
    const safeCalligraphyPracticum = professionalBucket
      && isSafeCalligraphyPracticumCompletion(course, mapping, row, catalog, profile);
    // This passes evidence, not graduation credit: the law allocator still requires 8 completed Courses / 32 credits.
    const safeLawPartial = professionalBucket && isSafeLawPartialSchooling(course, mapping, row, department, catalog, profile);
    if ((specialOfficialCourse(course.canonicalName, department, mapping) && !safeHistoryIntroduction && !safeCalligraphyPracticum) || profile?.curriculumApplicability === 'legacy_or_transition'
      || (row.recognizedExemption ?? 0) > 0 || (row.additionalEnrollment ?? 0) > 0 || row.earnedCreditsTotal > composition
      || (professionalBucket && !safeLawPartial && ['法律学科', '日本文学科', '史学科', '地理学科'].includes(department ?? '') && row.earnedCreditsTotal > 0 && row.earnedCreditsTotal < composition)) {
      hold('special_rule_evidence_required'); continue;
    }
    // H14: release only when ALL recognition identities are exact and disjoint.
    // Validate the official Course/Mapping owners too; ambiguous ownership cannot
    // prove different Courses. No-recognition behavior and later guards are unchanged.
    if (professionalBucket && recognitionIdentities.length > 0
      && (!profile || !officialCandidateMappings(fact, catalog, selectedScopeId, profile)
        || recognitionIdentities.some(result => result.kind !== 'resolved' || result.curriculumCourseId === id))) {
      hold('special_rule_evidence_required', 'recognized_overlap'); continue;
    }
    fact.methodEvidence = deriveMethodEvidence(row, records);
    const mediaEarned = fact.methodEvidence.allEarnedCreditsAreMedia;
    if (row.earnedCreditsTotal > 0 && ((mapping.mediaOnly && !mediaEarned)
      || (mapping.schoolingOnly && row.schoolingCreditsTotal !== row.earnedCreditsTotal && !mediaEarned))) {
      hold('special_rule_evidence_required', fact.methodEvidence.media === 'conflict' ? 'method_evidence_conflict' : 'method_evidence_required'); continue;
    }
    fact.allocation = { kind: candidates.length === 1 ? 'unique' : 'equivalent', mappingIds: fact.candidateMappingIds.slice() };
    let schooling: number | null = row.schoolingCreditsTotal;
    if (schooling === null && mediaEarned) {
      schooling = row.earnedCreditsTotal;
      fact.schoolingEvidence = { credits: schooling, source: 'media_earned', recordIds: fact.methodEvidence.recordIds.slice() };
    }
    // Valid positive official schooling takes precedence over media inference.
    // Only explicit 0 conflicts with positive all-media earned attribution.
    const schoolingConflict = mediaEarned && row.schoolingCreditsTotal === 0;
    if (schoolingConflict) fact.diagnostics.push('media_schooling_credits_conflict');
    if (row.earnedCreditsTotal === 0) schooling = 0;
    // H20: this normal row has passed identity/overlap, exemption, additional
    // enrollment and method guards. In the confirmed current curriculum,
    // profile recognized S owns a separate budget. Preserve the prior hold for
    // an unconfirmed curriculum; H20 does not establish curriculum applicability.
    else if (schoolingConflict || !validCredits(schooling) || schooling > row.earnedCreditsTotal || schooling > composition
      || (department === '法律学科' && LAW_SCHOOLING_EXCLUDED_CANONICAL_NAMES_2026.has(course.canonicalName))
      || (profile && profile.curriculumApplicability !== 'current_2026'
        && profile.admissionType !== 'first_year' && profile.admissionType !== 'unknown'
        && profile.recognizedCredits.schoolingEquivalentCredits !== 0)) {
      schooling = null; fact.diagnostics.push('schooling_evidence_requires_confirmation');
    }
    allocations.push({ fact, mapping: { ...mapping }, credits: row.earnedCreditsTotal,
      completedCredits: row.earnedCreditsTotal >= composition ? composition : 0, schoolingCredits: schooling });
  }
  return { facts, allocations };
}
