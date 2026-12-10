import assert from 'node:assert/strict';
import test from 'node:test';
import { calc, catalog, course, fixture, importState, initialState, profile, scope, slot } from './fixtures/graduation-projection-synthetic.mjs';
import { applyImport, importPreview } from '../src/planner/gradeImport/gradeImportApply.ts';
import { deriveOfficialGraduationFacts } from '../src/planner/graduation/officialGraduationFacts.ts';

const mappingId = '740cce61-61ab-48bb-ad52-5a404b4940b8';
const start = { ...initialState(), selectedScopeId: scope, graduationProfile: profile };
const byCode = code => catalog.offerings.find(o => o.classCode === code && o.mappingIds.includes(mappingId));
const spring = byCode('11005');
const autumn = byCode('21005');
const row = (name, slots, earned = 1) => course(name, '外国語', 1, earned, earned, slots);
const springSlot = slot(2026, '春', '2026-06-09', 1);
const fallSlot = slot(2026, '秋', '2026-11-11', 1);
const lateMedia = row(byCode('60005').name, [slot(2026, 'メ', '2027-01-10', 1)]);
const communication = course('英語２','外国語',2,2,0,[]);
Object.assign(communication.creditExam, {
  rawDate: '2025/11/09', date: '2025-11-09', rawCredits: '2', credits: 2, rawGrade: 'A', grade: 'A',
});

function display(saved) {
  const card = calc(saved).cards.find(c => c.requirementId === 'group-foreign');
  const english = card.details.find(d => d.label === '英語');
  return [english.earned, english.schooling, card.status];
}

function keptSourceRows(saved) {
  return saved.importedCourseAchievements.map(r =>
    [r.rawName, r.earnedCreditsTotal, r.schoolingCreditsTotal, JSON.parse(r.fingerprint)[3]]).sort();
}

test('an exact opening and a contradicting native term cannot authorize graduation credit', () => {
  assert.ok(spring && autumn);
  for (const [wrong, correct, native] of [[spring, autumn, fallSlot], [autumn, spring, springSlot]]) {
    const conflict = row(wrong.name, [native]);
    const clean = row(correct.name, [native]);
    assert.deepEqual(display(importState(conflict)), [0, 0, 'unknown']);
    assert.deepEqual(display(importState(conflict, lateMedia, communication)), [3, 1, 'unknown']);
    assert.deepEqual(display(importState(clean, lateMedia, communication)), [4, 2, 'satisfied']);
  }
  const wrong = importState(row(spring.name, [fallSlot]));
  const edited = { ...wrong, importedStudyRecords: wrong.importedStudyRecords.map(record =>
    ({ ...record, offeringId: autumn.id, academicYear: 2026, term: '秋' })) };
  assert.deepEqual(display(edited), [0, 0, 'unknown']);
  assert.deepEqual(keptSourceRows(wrong), keptSourceRows(edited));
});

test('an indivisible row stays held when either of its native slots is omitted', () => {
  const input = fixture(row(spring.name, [springSlot, fallSlot], 2), lateMedia, communication);
  const units = importPreview(input, catalog.offerings);
  assert.equal(units.length, 4);
  const original = keptSourceRows(applyImport(start, units, catalog.offerings));
  const orders = [units, units.toReversed(), [units[2], units[1], units[3], units[0]]];
  let cases = 0;
  for (const keep of ['両方','春','秋']) {
    for (const order of orders) {
      const selected = order.map(unit => ({ ...unit, selected: unit.rawName !== spring.name || keep === '両方' || unit.rawTerm === keep }));
      const saved = applyImport(start, selected, catalog.offerings);
      assert.deepEqual(keptSourceRows(saved), original);
      assert.deepEqual(display(saved), [3, 1, 'unknown']);
      assert.equal(saved.importedStudyRecords.length, keep === '両方' ? 4 : 3);
      cases++;
    }
  }
  console.log(`Period selection/reorder matrix: ${cases}`);
  assert.deepEqual(display(importState(row(spring.name, [springSlot, fallSlot], 2), communication)), [2, 0, 'unknown']);
});

test('aliases, uncomparable terms and other years do not inherit a 2026 period assertion', () => {
  const unknownYear = { ...fallSlot, rawYear: '', year: null };
  for (const [entry, expected] of [
    [row('英語Ｓ［５］', [fallSlot]), [1, 1, 'unsatisfied']],
    [row(spring.name, [slot(2025, '秋', '2025-11-11', 1)]), [1, 1, 'unsatisfied']],
    [row(spring.name, [slot(2026, '地', '2026-09-11', 1)]), [1, 1, 'unsatisfied']],
    [row(spring.name, [unknownYear]), [0, 0, 'unknown']],
    [row(spring.name, [slot(2026, '', '2026-11-11', 1)]), [0, 0, 'unknown']],
  ]) assert.deepEqual(display(importState(entry)), expected);

  const original = importState(row(spring.name, [fallSlot]));
  const equallyNamed = { ...autumn, name: spring.name };
  const extended = { ...catalog, offerings: [...catalog.offerings, equallyNamed] };
  const ambiguous = deriveOfficialGraduationFacts(original.importedCourseAchievements, original.importedStudyRecords,
    extended, scope, profile);
  assert.equal(ambiguous.allocations.find(a => a.mapping.mappingId === mappingId)?.credits, 1);
  assert.deepEqual(display(importState(row('英語Ｓ［５］', [springSlot]), row('英語Ｓ［５］', [fallSlot]))), [2, 2, 'unsatisfied']);
});

test('only a competing award claim can affect another row; an unawarded overlap cannot mint credit', () => {
  const optionalFall = slot(2026, '秋', null, 0);
  const valid = row(spring.name, [springSlot, optionalFall]);
  const zero = row('英語Ｓ［７］', [optionalFall], 0);
  const unknown = course('英語Ｓ［７］', '外国語', 1, null, null, [optionalFall]);
  assert.deepEqual(display(importState(valid, zero)), [1, 1, 'unsatisfied']);
  assert.deepEqual(display(importState(valid, unknown)), [1, 1, 'unknown']);
  assert.deepEqual(display(importState(valid, row('英語Ｓ［５］', [springSlot]))), [0, 0, 'unknown']);
});
