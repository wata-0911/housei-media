import type { Offering, PlannerCatalog, ThesisProgressStatus } from '../plannerCatalog';
import { createCreditClassifier } from '../planning/annualPlan';
import { createMappingResolver } from '../plannerHelpers';
import type { ProgressCard } from './graduationProgress';

export const JAPANESE_COURSE_PENDING = 'japanese-literature-course-pending';
export const japaneseThesisStatuses: readonly ThesisProgressStatus[] = ['not_started', 'planned', 'in_progress', 'earned'];

export function japaneseLiteratureScopes(catalog: PlannerCatalog) {
  return catalog.programs.filter(program => !program.isCommon
    && program.faculty === '文学部' && program.department === '日本文学科').map(program => program.scopeId);
}

export function createJapaneseLiteratureClassifier(catalog: PlannerCatalog) {
  const scopes = japaneseLiteratureScopes(catalog);
  const classifiers = scopes.map(scope => createCreditClassifier(catalog, scope));
  const resolve = createMappingResolver(catalog);
  return (offering: Offering): ReturnType<ReturnType<typeof createCreditClassifier>> => {
    const categories = classifiers.map(classify => classify(offering));
    const mappings = resolve(offering);
    const requirements = scopes.map(scope => JSON.stringify(mappings.filter(mapping => mapping.scopeId === scope)
      .map(mapping => JSON.stringify([mapping.category, mapping.field, mapping.requirementType, mapping.curriculumCredits, mapping.eligibleYears, mapping.schoolingOnly, mapping.mediaOnly])).sort()));
    if (scopes.length !== 3 || new Set(categories).size !== 1 || new Set(requirements).size !== 1) {
      return 'コース確定後に区分を表示';
    }
    return categories[0];
  };
}

export function commonJapaneseLiteratureCards(projections: readonly (readonly ProgressCard[])[]) {
  if (projections.length !== 3) return [];
  const commonIds = new Set(['group-general', 'group-foreign', 'group-physical']);
  return [...commonIds].flatMap(id => {
    const cards = projections.map(projection => projection.find(card => card.requirementId === id));
    const [first, ...rest] = cards;
    if (!first || rest.some(card => !card || card.ruleType !== first.ruleType
      || card.target !== first.target || card.unit !== first.unit)) return [];
    if (rest.every(card => JSON.stringify(card) === JSON.stringify(first))) return [first];
    const unanimous = (key: 'earned' | 'inProgress' | 'planned') =>
      rest.every(card => card?.[key] === first[key]) ? first[key] : null;
    return [{ requirementId: id, label: first.label, ruleType: first.ruleType, target: first.target,
      unit: first.unit, status: 'unknown' as const, reason: '適用コースにより集計または判定が異なります。',
      earned: unanimous('earned'), inProgress: unanimous('inProgress'), planned: unanimous('planned'),
      sourceRefs: first.sourceRefs }];
  });
}
