import assert from 'node:assert/strict';
import test from 'node:test';
import { calc, catalog, course, fixture, importState, initialState, ms, profile, scope, slot } from './fixtures/graduation-projection-synthetic.mjs';
import { applyImport, importPreview } from '../src/planner/gradeImport/gradeImportApply.ts';

const mediaEarly = '英語S［2］(前期メディア)';
const mediaLate = '英語S［1］(後期メディア)';
const row = (name, slots, earned = 1, schooling = earned) => course(name, '外国語', 1, earned, schooling, slots);
const early = row(mediaEarly, [slot(2026, 'メ', '2026-07-20', 1)]);
const late = row(mediaLate, [slot(2026, 'メ', '2027-01-22', 1)]);
const normal = row('英語Ｓ［５］', [slot(2026, '春', '2026-06-07', 1)]);
const firstClass = catalog.offerings.find(o => o.name === '英語Ｓ［５］（春期スクーリング）');
const secondClass = catalog.offerings.find(o => o.name === '英語Ｓ［２］（春期スクーリング）');

function view(state) {
  const card = calc(state).cards.find(c => c.requirementId === 'group-foreign');
  const english = card.details.find(d => d.label === '英語');
  return [english.earned, english.schooling, card.status];
}

test('verified native メ awards count as S with or without ordinary schooling', () => {
  for (const rows of [[early], [late], [row('英語Ｓ', [slot(2025, 'メ', '2025-08-03', 1)])]]) {
    const saved = importState(...rows);
    assert.equal(saved.importedStudyRecords[0].rawTerm, 'メ');
    assert.deepEqual(view(saved), [1, 1, 'unsatisfied']);
  }
  assert.deepEqual(view(importState(early, late)), [2, 2, 'unsatisfied']);
  assert.deepEqual(view(importState(
    row('英語Ｓ［２］', early.schoolings), row('英語Ｓ［１］', late.schoolings),
  )), [2, 2, 'unsatisfied']);
  assert.deepEqual(view(importState(early, normal)), [2, 2, 'unsatisfied']);
  assert.deepEqual(view(importState(early, late, normal)), [3, 3, 'unsatisfied']);
});

test('メ, dates and distinct labels do not alone prove two media attendances', () => {
  const sameOpening = row('英語Ｓ［２］', [slot(2026, 'メ', '2026-08-13', 1)]);
  const sameName = row(mediaEarly, [slot(2026, 'メ', '2026-08-13', 1)]);
  const ambiguousCopy = row('英語Ｓ', [slot(2026, 'メ', '2027-02-04', 1)]);
  for (const second of [sameOpening, sameName, ambiguousCopy]) {
    assert.deepEqual(view(importState(early, second)), [0, 0, 'unknown']);
    assert.deepEqual(view(importState(second, early)), [0, 0, 'unknown']);
  }
  const previousYear = row('英語Ｓ', [slot(2025, 'メ', '2025-08-03', 1)]);
  assert.deepEqual(view(importState(previousYear, late)), [2, 2, 'unsatisfied']);
});

test('unknown fields and raw メ contradictions hold the affected unit', () => {
  const check = one => assert.deepEqual(view(importState(one)), [0, 0, 'unknown']);
  check(row(mediaEarly, [{ ...slot(2026, 'メ', '2026-07-20', 1), rawYear: '', year: null }]));
  check(row(mediaEarly, [slot(2026, '', '2026-07-20', 1)]));
  check(row(mediaEarly, [slot(2026, 'メ', '2025-07-20', 1)]));
  check(row(firstClass.name, [slot(2026, 'メ', '2026-07-20', 1)]));
  check(row(mediaEarly, [slot(2026, '春', '2026-07-20', 1)]));
  check(row(mediaEarly, [slot(2026, 'メ', '2026-07-20', 1)], 0, 0));
  const failed = row(mediaEarly, [{ ...slot(2026, 'メ', '2026-07-20', 1), rawGrade: 'D', grade: 'D' }, slot(2026, 'メ', null, 0)]);
  const units = importPreview(fixture(failed, late), catalog.offerings);
  for (const omitD of [false, true]) {
    const save = applyImport({ ...initialState(), selectedScopeId: scope, graduationProfile: profile },
      units.map(u => ({ ...u, selected: !(omitD && u.grade === 'D') })), catalog.offerings);
    assert.deepEqual(view(save), [1, 1, 'unknown']);
    assert.equal(JSON.parse(save.importedCourseAchievements.find(x => x.rawName === mediaEarly).fingerprint)[3][0][4], 'D');
  }
  const explicitZero = row(mediaEarly, [slot(2026, 'メ', null, 0)], 0, 0);
  const unknown = row(mediaEarly, [slot(2026, 'メ', null, null)], null, null);
  assert.deepEqual(view(importState(explicitZero)), [0, 0, 'unsatisfied']);
  assert.deepEqual(view(importState(late, explicitZero)), [1, 1, 'unsatisfied']);
  assert.deepEqual(view(importState(late, unknown)), [1, 1, 'unknown']);
});

test('media selection subsets cannot increase the award, and harmless unset slots do not hide it', () => {
  const withOptional = { ...early, schoolings: [early.schoolings[0], slot(2026, 'メ', null, 0)] };
  const input = fixture(withOptional, late);
  const units = importPreview(input, catalog.offerings);
  assert.equal(units.length, 3);
  const orders = [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
  const state = { ...initialState(), selectedScopeId: scope, graduationProfile: profile };
  const source = saved => saved.importedCourseAchievements.map(r => r.fingerprint).sort();
  const raw = source(applyImport(state, units, catalog.offerings));
  for (let mask = 0; mask < 8; mask++) {
    const selected = units.map((unit, i) => ({ ...unit, selected: Boolean(mask & 2 ** i) }));
    const expected = selected.filter(unit => unit.selected && unit.credits === 1).length;
    for (const order of orders) {
      const saved = applyImport(state, order.map(i => selected[i]), catalog.offerings);
      assert.deepEqual(view(saved).slice(0,2), [expected, expected]);
      if (saved.importedCourseAchievements.length === 2) assert.deepEqual(source(saved), raw);
    }
  }
  const uncertainDuplicate = row(mediaEarly, [early.schoolings[0],slot(2026, 'メ','2026-08-24',1)], 2);
  assert.deepEqual(view(importState(uncertainDuplicate)), [0,0,'unknown']);
  console.log('Media selection matrix: 8 subsets × 6 orderings = 48');
});

test('two spring plans survive one official result and a duplicate reimport', () => {
  assert.ok(firstClass && secondClass);
  const items = [ms(firstClass, 'planned'), ms(secondClass, 'planned')];
  const start = { ...initialState(), selectedScopeId: scope, graduationProfile: profile, items };
  const input = fixture(row(firstClass.name, normal.schoolings));
  const makePreview = (state) => importPreview(input, catalog.offerings, state.importedStudyRecords, state.importedCourseAchievements);
  assert.deepEqual(view(start), [0, 0, 'unsatisfied']);
  assert.deepEqual(calc(start).cards.find(c => c.requirementId === 'group-foreign').details[0].planned, 2);
  const saved = applyImport(start, makePreview(start), catalog.offerings);
  assert.deepEqual(saved.items, items);
  assert.deepEqual(view(saved), [1, 1, 'unsatisfied']);
  assert.equal(saved.importedCourseAchievements.length, 1);
  assert.deepEqual(applyImport(saved, makePreview(saved), catalog.offerings), saved);
  assert.deepEqual(applyImport(saved, makePreview(saved).map(u => ({ ...u, selected: false })), catalog.offerings), saved);
  const alsoManuallyMarkedEarned = { ...saved, items: [{ ...items[0], status: 'earned' }, items[1]] };
  assert.deepEqual(view(alsoManuallyMarkedEarned), [1, 1, 'unsatisfied']);
  assert.deepEqual(view(JSON.parse(JSON.stringify(saved))), [1, 1, 'unsatisfied']);
});
