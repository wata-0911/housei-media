import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calc, catalog, course, fixture, importState, initialState, profile, scope, slot,
} from './fixtures/graduation-projection-synthetic.mjs';
import { applyImport, importPreview } from '../src/planner/gradeImport/gradeImportApply.ts';
import { deriveOfficialGraduationFacts, officialFactCreditState } from '../src/planner/graduation/officialGraduationFacts.ts';
import { calculateGraduationProgress } from '../src/planner/graduation/graduationProgress.ts';

const englishMapping = '740cce61-61ab-48bb-ad52-5a404b4940b8';
const start = { ...initialState(), selectedScopeId: scope, graduationProfile: profile };
const row = (number, slots, earned = 1, schooling = earned) =>
  course(`英語Ｓ［${number}］`, '外国語', 1, earned, schooling, slots);
const optional = slot(2025, '春', null, null);
const fall = row('５', [slot(2026, '秋', '2026-11-01', 1), optional]);
const winter = row('６', [slot(2026, '冬', '2026-12-04', 1)]);
const zero = row('７', [optional], 0);
const communications = (label) => catalog.offerings.find(offering => offering.method === 'correspondence'
  && offering.resolutionStatus === 'matched' && offering.credits === 2
  && offering.mappingIds.some(id => catalog.mappings.some(mapping => mapping.mappingId === id && mapping.field === label)));

function communicationRow(label = '英語') {
  const result = course(communications(label).name, '外国語', 2, 2, 0, []);
  Object.assign(result.creditExam, { rawDate: '2025/10/08', date: '2025-10-08', rawCredits: '2', credits: 2, rawGrade: 'A', grade: 'A' });
  return result;
}

function facts(state) {
  return deriveOfficialGraduationFacts(state.importedCourseAchievements, state.importedStudyRecords, catalog, scope, profile);
}

function englishFact(state) {
  return facts(state).facts.find(fact => fact.candidateMappingIds.includes(englishMapping));
}

function graduation(state, usingProfile = profile) {
  const result = usingProfile === profile ? calc(state)
    : calculateGraduationProgress(state.items, catalog, scope, [], 'not_selected', state.importedStudyRecords,
      state.importedCourseAchievements, usingProfile);
  const foreign = result.cards.find(card => card.requirementId === 'group-foreign');
  const english = foreign.details.find(detail => detail.label === '英語');
  return [english.earned, english.schooling, foreign.status];
}

const fingerprintRows = state => state.importedCourseAchievements.map(r =>
  JSON.stringify([r.fingerprint, r.earnedCreditsTotal, r.schoolingCreditsTotal])).sort();

function permutations(order) {
  if (!order.length) return [[]];
  return order.flatMap((item, i) => permutations(order.filter((_, index) => i !== index))
    .map(remaining => [item, ...remaining]));
}

test('every selection subset and ordering may only allocate its own evidenced awards', () => {
  const input = fixture(fall, winter, zero, communicationRow());
  const units = importPreview(input, catalog.offerings);
  assert.equal(units.length, 5);
  const all = fingerprintRows(applyImport(start, units, catalog.offerings));
  const subsets = Array.from({ length: 2 ** units.length }, (_, mask) => new Set(units.filter((_, i) => mask & 2 ** i)));
  const orders = permutations(units);
  let cases = 0;
  for (const [mask, chosen] of subsets.entries()) {
    const selectedAwards = [...chosen].filter(unit => unit.method === 'schooling' && unit.credits === 1).length;
    const full = applyImport(start, units.map(unit => ({ ...unit, selected: chosen.has(unit) })), catalog.offerings);
    const intendedRows = [...new Set([...chosen].map(unit => unit.rawName))].sort();
    assert.deepEqual(full.importedCourseAchievements.map(r => r.rawName).sort(), intendedRows);
    const before = JSON.stringify(full);
    const [earned, school, status] = graduation(full);
    assert.equal(school, selectedAwards, `mask ${mask}`);
    assert.equal(earned, selectedAwards + ([...chosen].some(u => u.method === 'correspondence') ? 2 : 0), `mask ${mask}`);
    assert.equal(status === 'satisfied', earned === 4 && school === 2, `mask ${mask}`);
    assert.equal(JSON.stringify(full), before);
    for (const order of orders) {
      const saved = applyImport(start, order.map(unit => ({ ...unit, selected: chosen.has(unit) })), catalog.offerings);
      assert.deepEqual(fingerprintRows(saved), fingerprintRows(full));
      const allocations = facts(saved).allocations.filter(a => a.mapping.mappingId === englishMapping);
      assert.equal(allocations.reduce((sum, a) => sum + a.credits, 0), school);
      cases++;
    }
    if (intendedRows.length === 4) assert.deepEqual(fingerprintRows(full), all);
  }
  console.log(`Selection matrix: ${subsets.length} subsets × ${orders.length} orderings = ${cases}`);
});

test('unchecking a contradictory D never frees a credit or an otherwise confirmed slot in that row', () => {
  const failed = { ...slot(2026, '秋', '2026-11-01', 1), rawGrade: 'D', grade: 'D' };
  const raw = row('５', [failed, optional]);
  const units = importPreview(fixture(raw, winter, communicationRow()), catalog.offerings);
  for (const selected of [true, false]) {
    for (const order of [units, units.toReversed()]) {
      const saved = applyImport(start, order.map(unit => ({ ...unit, selected: unit.grade === 'D' ? selected : true })), catalog.offerings);
      assert.deepEqual(graduation(saved), [3, 1, 'unknown']);
      assert.equal(englishFact(saved).englishSchoolingEvidence.unresolved, true);
      assert.ok(saved.importedCourseAchievements.some(source => source.rawName === raw.rawName && JSON.parse(source.fingerprint)[3][0][4] === 'D'));
    }
    const one = applyImport(start, units.filter(unit => unit.rawName === raw.rawName)
      .map(unit => ({ ...unit, selected: unit.grade === 'D' ? selected : true })), catalog.offerings);
    assert.deepEqual(graduation(one), [0, 0, 'unknown']);
  }
});

test('period overlap needs an award conflict; a unique pinned class can distinguish same-term awards', () => {
  const spring = (number, date) => row(number, [slot(2026, '春', date, 1)]);
  const fifth = spring('５', '2026-06-07');
  assert.deepEqual(graduation(importState(fifth, spring('２', '2026-06-07'))), [2, 2, 'unsatisfied']);
  assert.deepEqual(graduation(importState(fifth, spring('６', '2026-06-20'))), [0, 0, 'unknown']);
  assert.deepEqual(graduation(importState(fifth, spring('５', '2026-06-20'))), [0, 0, 'unknown']);
  assert.deepEqual(graduation(importState(fall, winter, zero, communicationRow())), [4, 2, 'satisfied']);
  assert.deepEqual(graduation(importState(fall, winter, zero, communicationRow('独語'))), [2, 2, 'unsatisfied']);
});

test('explicit zero and unknown remain distinct while an unrelated confirmed award remains visible', () => {
  const pending = row('７', [optional], null, null);
  assert.deepEqual(graduation(importState(fall, pending)), [1, 1, 'unknown']);
  assert.deepEqual(graduation(importState(fall, zero)), [1, 1, 'unsatisfied']);
  const zeros = importState(zero, row('１', [slot(2024, '夏', null, 0)], 0));
  assert.equal(officialFactCreditState(englishFact(zeros)).allZero, true);
  assert.equal(officialFactCreditState(englishFact(importState(pending))).allZero, false);
  const badZero = row('７', [slot(2025, '春', '2025-05-12', 1)], 0);
  const exemptions = { ...zero, recognizedExemption: { raw: '1', value: 1 } };
  const additional = { ...zero, additionalEnrollment: { raw: '1', value: 1 } };
  for (const bad of [badZero, exemptions, additional, row('７', [optional], 2, 1)]) {
    const saved = importState(winter, bad);
    assert.deepEqual(graduation(saved), [1, 1, 'unknown']);
    assert.deepEqual(graduation(importState(bad)), [0, 0, 'unknown']);
  }
  assert.deepEqual(graduation(importState(fall, winter), { ...profile, curriculumApplicability: 'legacy_or_transition' }), [0, 0, 'unknown']);
});

test('a missing award detail holds only its increment and a verified excess stays above the displayed cap', () => {
  const old = row('１', [slot(2024, '春', '2024-06-11', 1), slot(2024, '夏', '2024-08-12', 1)], 2);
  const older = row('２', [slot(2023, '秋', '2023-10-11', 1)]);
  for (const [input, expected] of [
    [[fall], [1, 1, 'unsatisfied']],
    [[fall, winter], [2, 2, 'unsatisfied']],
    [[old, fall], [3, 3, 'unsatisfied']],
    [[old, fall, winter], [4, 4, 'satisfied']],
    [[old, fall, winter, older], [4, 4, 'satisfied']],
  ]) {
    assert.deepEqual(graduation(importState(...input)), expected);
  }
  assert.deepEqual(englishFact(importState(old, fall, winter, older)).englishSchoolingEvidence,
    { verifiedSourceCredits: 5, countableCredits: 4, unresolved: false });
  const full = importState(old, fall);
  const partial = { ...full, importedStudyRecords: full.importedStudyRecords.filter(r => r.rawYear !== '2024' || r.rawTerm === '夏') };
  assert.deepEqual(englishFact(partial).englishSchoolingEvidence, { verifiedSourceCredits: 3, countableCredits: 2, unresolved: true });
  assert.deepEqual(graduation(partial), [2, 2, 'unknown']);
  const replay = importPreview(fixture(old, fall), catalog.offerings, full.importedStudyRecords, full.importedCourseAchievements);
  assert.deepEqual(applyImport(full, replay, catalog.offerings), full);
  assert.equal(JSON.stringify(full), JSON.stringify(applyImport(full, replay.map(unit => ({ ...unit, selected: false })), catalog.offerings)));
});
