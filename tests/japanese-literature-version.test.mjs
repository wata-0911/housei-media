import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ProfileBasicSettings from '../src/components/planner/profile/ProfileBasicSettings.tsx';
import { openSameOriginAuthority, SAME_ORIGIN_AUTHORITY as A } from '../src/planner/candidate2026/sameOriginAuthority.ts';
import { STORAGE_KEY as P, BACKUP_KEY as R, initialState } from '../src/planner/backup/storage.ts';
import { createPlannerBackup } from '../src/planner/backup/plannerBackup.ts';
import { catalog } from '../src/planner/catalog/catalog.ts';
import { backupRawDigest } from '../src/planner/digest.ts';
import { commonJapaneseLiteratureCards, createJapaneseLiteratureClassifier, japaneseLiteratureScopes } from '../src/planner/graduation/japaneseLiterature.ts';
import { calculateGraduationProgress } from '../src/planner/graduation/graduationProgress.ts';
import { deriveImportedAchievements } from '../src/planner/gradeImport/importedAchievementCalculations.ts';
import { importedEarnedCreditsTotal } from '../src/planner/gradeImport/gradeImportApply.ts';
import { course, health, importState, slot } from './fixtures/graduation-projection-synthetic.mjs';
import { createSearchYearAssessment, eligibilityYearsLabel, yearEligibility } from '../src/planner/planning/yearEligibility.ts';
import { plannerItemFromCourseSearch } from '../src/planner/planning/plannerItemState.ts';
import { stateForScopeChange, setThesisProgressForScope } from '../src/planner/graduation/thesisSelection.ts';

const scopes = japaneseLiteratureScopes(catalog);
const encode = text => new TextEncoder().encode(text);
const pending = { affiliation: null, pending: true, applyThesis: false };
const select = (affiliation, applyThesis = false) => ({ affiliation, pending: false, applyThesis });
const confirmed = () => true;
const storeFixture = () => {
  const values = new Map();
  let queue = Promise.resolve();
  let beforeCheck = async () => {};
  const writes = [];
  const store = {
    getItem: key => values.get(key) ?? null,
    setItem(key, raw) {
      if (store.full) throw new DOMException('quota', 'QuotaExceededError');
      assert.equal(key, A);
      writes.push(raw);
      values.set(key, raw);
    },
  };
  const locks = { request(_name, _options, work) {
    const next = queue.then(work);
    queue = next.catch(() => {});
    return next;
  } };
  const open = (factory = openSameOriginAuthority) => factory({ store, catalog, locks, isAdmitted: confirmed,
    checkEnvironment: () => beforeCheck() });
  return { open, values, writes, store, inspect(fn) { beforeCheck = fn; } };
};

async function collect(port, method) {
  let output;
  await port[method](raw => { output = raw; });
  return output;
}

async function receiptFor(port, text) {
  const receipt = await port.prepareRestore(encode(text));
  let proof;
  await port.protectionFile(receipt, raw => { proof = raw; });
  await port.verifyRestore(receipt, encode(text), encode(proof));
  return { receipt, proof };
}

test('v6 migration from protected legacy P/R retains exact originals and requires live consent and the lock', async () => {
  const f = storeFixture();
  const oldState = initialState();
  f.values.set(P, JSON.stringify(oldState, null, 2));
  f.values.set(R, 'archived recovery bytes');
  const port = f.open();
  await assert.rejects(port.changeJapaneseLiterature(null, pending, confirmed), /保護付き移行/);
  const oldBackup = JSON.stringify(await createPlannerBackup(f.values.get(P), catalog));
  const { receipt } = await receiptFor(port, oldBackup);
  const oldView = await port.restore(receipt, confirmed);
  assert.equal(oldView.state.selectedScopeId, null);
  assert.equal(oldView.japaneseLiterature, undefined);
  await assert.rejects(port.changeJapaneseLiterature(oldView.raw, pending, () => false));
  assert.equal(f.writes.length, 1);
  const oldTab = f.open();
  const migrated = await port.changeJapaneseLiterature(oldView.raw, pending, confirmed);
  const raw = JSON.parse(migrated.raw);
  assert.deepEqual(migrated.japaneseLiterature, { pending: true, unassignedThesis: null });
  assert.equal(raw.version, 6);
  assert.equal(raw.mediaVersion, 2);
  assert.equal(raw.primaryRaw, f.values.get(P));
  assert.equal(raw.japaneseLiterature.priorAuthority, oldView.raw);
  assert.deepEqual(raw.legacy, { p: f.values.get(P), r: 'archived recovery bytes' });
  await assert.rejects(oldTab.save(oldView.raw, oldState, confirmed), /停止/);
  await assert.rejects(port.save(migrated.raw, stateForScopeChange(migrated.state, catalog, scopes[0]), confirmed));
  assert.equal(f.writes.length, 2);
  assert.deepEqual((await f.open().refresh()).japaneseLiterature, migrated.japaneseLiterature);
});

test('the pending choice explains immediate saving before the first migration', () => {
  const props = {
    catalog, scopeId: scopes[0], profile: initialState().graduationProfile, disabled: false,
    onScopeChange() {}, onProfileChange() {}, onJapaneseCoursePending() {},
  };
  const render = extra => renderToStaticMarkup(createElement(ProfileBasicSettings, { ...props, ...extra }));
  const first = render({ japaneseCoursePendingStartsV6: true });
  const existing = render({ japaneseCoursePendingStartsV6: false });
  const note = 'コース未選択」を選ぶとすぐ保存します。';
  const prior = '初回は移行前の原文を保持します。旧版では開けなくなります。';
  assert.ok(first.indexOf(note) >= 0 && first.indexOf(note) < first.indexOf('<select'));
  assert.match(first, /aria-describedby="profile-course-pending-note"/);
  assert.ok(first.includes(prior));
  assert.ok(existing.includes(note) && !existing.includes(prior));
  assert.ok(!render({ onJapaneseCoursePending: undefined }).includes(note));
});

test('two immediate requests from the same rendered raw allow one write and retain v6 originals on reselection', async () => {
  const f = storeFixture();
  const port = f.open();
  const first = await port.save(null, stateForScopeChange(initialState(), catalog, scopes[0]), confirmed);
  const peer = f.open();
  const results = await Promise.allSettled([
    port.changeJapaneseLiterature(first.raw, pending, confirmed),
    peer.changeJapaneseLiterature(first.raw, pending, confirmed),
  ]);
  assert.deepEqual(results.map(r => r.status), ['fulfilled', 'rejected']);
  const migrated = results[0].value;
  await assert.rejects(port.changeJapaneseLiterature(first.raw, pending, confirmed), /停止/);
  assert.equal(f.writes.length, 2);
  const thesis = await port.changeJapaneseLiterature(migrated.raw, { thesis: 'in_progress' }, confirmed);
  const selected = await port.changeJapaneseLiterature(thesis.raw, select(scopes[0]), confirmed);
  const reselected = await port.changeJapaneseLiterature(selected.raw, pending, confirmed);
  for (const view of [migrated, thesis, selected, reselected]) {
    assert.equal(JSON.parse(view.raw).japaneseLiterature.priorAuthority, first.raw);
  }
  assert.deepEqual(reselected.japaneseLiterature, { pending: true, unassignedThesis: 'in_progress' });
  assert.equal(f.writes.length, 5);
});

test('all three course transitions retain separate progress and resolve unassigned thesis only when confirmed', async () => {
  assert.equal(scopes.length, 3);
  for (const [index, scope] of scopes.entries()) {
    const f = storeFixture(), port = f.open();
    const otherScope = scopes[(index + 1) % scopes.length];
    const next = stateForScopeChange(initialState(), catalog, scope);
    const first = await port.save(null, setThesisProgressForScope(next, catalog, otherScope, { status: 'earned' }), confirmed);
    const unknown = await port.changeJapaneseLiterature(first.raw, pending, confirmed);
    const thesis = await port.changeJapaneseLiterature(unknown.raw, { thesis: 'in_progress' }, confirmed);
    const changed = await port.changeJapaneseLiterature(thesis.raw, select(scope), confirmed);
    assert.equal(changed.state.thesisProgressByScope[scope].status, 'not_started');
    assert.equal(changed.japaneseLiterature.unassignedThesis, 'in_progress');
    await assert.rejects(port.changeJapaneseLiterature(changed.raw, select(otherScope, true), confirmed), /適用を保留/);
    assert.equal(f.values.get(A), changed.raw);
    const applied = await port.changeJapaneseLiterature(changed.raw, select(scope, true), confirmed);
    assert.equal(applied.state.thesisProgressByScope[scope].status, 'in_progress');
    assert.equal(applied.state.thesisProgressByScope[otherScope].status, 'earned');
    assert.equal(applied.japaneseLiterature.unassignedThesis, null);
    const again = await port.changeJapaneseLiterature(applied.raw, pending, confirmed);
    const different = await port.changeJapaneseLiterature(again.raw, select(otherScope), confirmed);
    assert.deepEqual(different.state.thesisProgressByScope, applied.state.thesisProgressByScope);
    assert.equal(f.writes.length, 7);
  }
});

test('pending Japanese state round trips with a v6 portable backup and protected confirmation', async () => {
  const f = storeFixture(), port = f.open();
  const pendingView = await port.changeJapaneseLiterature(null, pending, confirmed);
  const edited = await port.changeJapaneseLiterature(pendingView.raw, { thesis: 'planned' }, confirmed);
  const offering = catalog.offerings.find(row => row.name === '日本美術史');
  const next = { ...edited.state, items: [plannerItemFromCourseSearch(offering.id)] };
  const saved = await port.save(edited.raw, next, confirmed);
  const exported = await collect(port, 'exportAuthority');
  const wrapped = JSON.parse(exported);
  assert.equal(wrapped.format, 'hosei-planner:2026:portable:v6');
  assert.equal(wrapped.envelope, saved.raw);
  await assert.rejects(collect(port, 'exportLegacyCompatibleAuthority'), /新版/);
  const destination = storeFixture(), receiver = destination.open();
  await assert.rejects(receiver.prepareRestore(encode(JSON.stringify({ ...wrapped, sha256: 'wrong' }))));
  await assert.rejects(receiver.prepareRestore(encode(JSON.stringify({ ...wrapped, format: 'hosei-planner:2026:portable:v3' }))));
  for (const modify of [
    raw => ({ ...raw, version: 7 }),
    raw => ({ ...raw, mediaVersion: 6 }),
    raw => ({ ...raw, japaneseLiterature: { ...raw.japaneseLiterature, pending: null } }),
    raw => ({ ...raw, japaneseLiterature: { ...raw.japaneseLiterature, unassignedThesis: 'not_started' } }),
    raw => ({ ...raw, japaneseLiterature: { ...raw.japaneseLiterature, priorAuthority: saved.raw } }),
    raw => ({ ...raw, primaryRaw: JSON.stringify({ ...saved.state, selectedScopeId: scopes[0] }) }),
  ]) {
    const envelope = JSON.stringify(modify(JSON.parse(saved.raw)));
    await assert.rejects(receiver.prepareRestore(encode(JSON.stringify({ ...wrapped, envelope, sha256: await backupRawDigest(envelope) }))));
  }
  const declined = await receiptFor(receiver, exported);
  await assert.rejects(receiver.restore(declined.receipt, () => false));
  const checked = await receiptFor(receiver, exported);
  await assert.rejects(receiver.verifyRestore(checked.receipt, encode(exported), encode(checked.proof + ' ')), /一致/);
  await receiver.verifyRestore(checked.receipt, encode(exported), encode(checked.proof));
  const restored = await receiver.restore(checked.receipt, confirmed);
  assert.deepEqual(restored.japaneseLiterature, saved.japaneseLiterature);
  assert.deepEqual(restored.state, saved.state);
  assert.equal(destination.writes.length, 1);
});

test('lossless compatible output requires empty extension values and protects v6 before reverting', async () => {
  const f = storeFixture(), port = f.open();
  const old = await port.save(null, initialState(), confirmed);
  const oldBackup = await collect(port, 'exportAuthority');
  const jp = await port.changeJapaneseLiterature(old.raw, pending, confirmed);
  await assert.rejects(port.prepareRestore(encode(oldBackup)), /保持できません/);
  const selected = await port.changeJapaneseLiterature(jp.raw, select(scopes[0]), confirmed);
  await assert.rejects(port.prepareRestore(encode(oldBackup)), /保持できません/);
  const lossless = await collect(port, 'exportLegacyCompatibleAuthority');
  assert.equal(JSON.parse(lossless).format, 'hosei-planner:2026:portable:v3');
  const { receipt, proof } = await receiptFor(port, lossless);
  assert.equal(JSON.parse(proof).a, selected.raw);
  assert.ok(receipt.changed.some(change => change.includes('移行前')));
  const back = await port.restore(receipt, confirmed);
  assert.equal(JSON.parse(back.raw).version, 3);
  assert.deepEqual(back.state, selected.state);
  assert.equal(f.writes.length, 4);
});

test('quota, cancellation during the check, and concurrent contenders leave original bytes intact', async () => {
  const f = storeFixture(), port = f.open();
  const first = await port.save(null, initialState(), confirmed);
  const before = [...f.values];
  f.store.full = true;
  await assert.rejects(port.changeJapaneseLiterature(first.raw, pending, confirmed), /quota/);
  assert.deepEqual([...f.values], before);
  f.store.full = false;
  let confirmedNow = true;
  f.inspect(async () => { confirmedNow = false; });
  await assert.rejects(port.changeJapaneseLiterature(first.raw, pending, () => confirmedNow));
  assert.deepEqual([...f.values], before);
  f.inspect(async () => {});
  const challenger = f.open();
  const results = await Promise.allSettled([
    port.changeJapaneseLiterature(first.raw, pending, confirmed),
    challenger.save(first.raw, initialState(), confirmed),
  ]);
  assert.deepEqual(results.map(result => result.status), ['fulfilled', 'rejected']);
  assert.equal(f.writes.length, 2);
});

test('common general groups agree, and disputed Japanese course requirements cannot be combined', () => {
  const classify = createJapaneseLiteratureClassifier(catalog);
  const differing = catalog.offerings.filter(row => row.name === '日本美術史').map(classify);
  assert.ok(differing.includes('コース確定後に区分を表示'), JSON.stringify(differing));
  assert.ok(catalog.offerings.some(row => classify(row) === '一般教育：人文'));
  const state = initialState();
  const cardSets = scopes.map(scope => calculateGraduationProgress([], catalog, scope, [], 'selected', [], [], state.graduationProfile).cards);
  const shared = commonJapaneseLiteratureCards(cardSets);
  assert.deepEqual(shared.map(card => card.requirementId), ['group-general', 'group-foreign', 'group-physical']);
  const third = cardSets[2].map(card => card.requirementId !== 'group-general' ? card : { ...card, status: 'satisfied', planned: 99 });
  const disputed = commonJapaneseLiteratureCards([cardSets[0], cardSets[1], third])[0];
  assert.equal(disputed.status, 'unknown');
  assert.equal(disputed.earned, shared[0].earned);
  assert.equal(disputed.planned, null);
});

test('official quantities, explicit zero and unknown survive pending selection and duplicate against self credit once', async () => {
  const exactHealth = course(health.name, '保健体育', 2, 2, 2, [slot(2026, 'メ', '2026-11-11', 2)]);
  const explicitZero = course('合成の未修得科目', '一般教育', 2, 0, 0, []);
  const unknown = course('合成の数量未確認科目', '一般教育', 2, null, null, []);
  const imported = importState(exactHealth, explicitZero, unknown);
  const items = [{ ...plannerItemFromCourseSearch(health.id), status: 'earned' }];
  const profile = imported.graduationProfile;
  const f = storeFixture(), port = f.open();
  const saved = await port.save(null, { ...imported, items }, confirmed);
  const enrolled = await port.changeJapaneseLiterature(saved.raw, pending, confirmed);
  assert.deepEqual(enrolled.state.importedCourseAchievements, saved.state.importedCourseAchievements);
  assert.deepEqual(enrolled.state.importedStudyRecords, saved.state.importedStudyRecords);
  assert.deepEqual(enrolled.state.graduationProfile, profile);
  const rows = enrolled.state.importedCourseAchievements;
  assert.deepEqual(rows.map(row => row.earnedCreditsTotal), [2, 0, null]);
  assert.equal(importedEarnedCreditsTotal(rows), 2);
  const offerings = new Map(catalog.offerings.map(offering => [offering.id, offering]));
  const derived = deriveImportedAchievements(enrolled.state.importedStudyRecords, offerings, items, rows, catalog, null);
  assert.equal(derived.plannerItems.filter(item => item.status === 'earned').length, 0);
  const projections = scopes.map(scope => calculateGraduationProgress(items, catalog, scope, [], 'selected',
    enrolled.state.importedStudyRecords, rows, profile).cards);
  const physical = commonJapaneseLiteratureCards(projections).find(card => card.requirementId === 'group-physical');
  assert.equal(physical.earned, 2);
  assert.equal(physical.target, 2);
  assert.equal(f.writes.length, 2);
});

const yearCollisions = new Map([
  ['3ff07079-d8a2-49a2-b051-d05cebf7ab9b', '62761c10-3b3b-42be-b98f-4c191cda556a'],
  ['a967b085-2820-476c-8b86-2c83d237a790', 'a41b5c04-4723-4dfd-805d-29b271e99afa'],
]);

test('pending Japanese affiliation holds year conflicts without changing the other 684 opening assessments', () => {
  const assess = createSearchYearAssessment(catalog, null, true);
  const hold = '履修可能学年: 判定保留';
  const mappings = catalog.mappings.filter(mapping => scopes.includes(mapping.scopeId));
  const relevant = new Set(mappings.map(mapping => mapping.mappingId));
  const tally = { agreed: 0, existingHold: 0, corrected: 0 };
  const corrected = [];
  assert.equal(catalog.offerings.length, 686);

  for (const offering of catalog.offerings) {
    const previous = eligibilityYearsLabel(offering, null, catalog);
    const outcome = assess(offering, null);
    assert.equal(outcome.eligibility, null);
    if (!yearCollisions.has(offering.id)) assert.equal(outcome.label, previous, offering.id);
    if (!offering.mappingIds.some(id => relevant.has(id))) continue;

    const allCourses = scopes.map(scope => eligibilityYearsLabel(offering, scope, catalog));
    if (outcome.label !== previous) {
      assert.deepEqual(allCourses, [hold, hold, hold], offering.id);
      assert.equal(previous, '履修可能学年: 3〜4年');
      assert.deepEqual(assess(offering, 2), { label: hold, eligibility: 'unknown' });
      assert.equal(yearEligibility(offering, null, 2, catalog), 'ineligible');
      corrected.push(offering.id);
      tally.corrected++;
    } else if (allCourses.every(label => label === outcome.label)) {
      tally.agreed++;
    } else {
      assert.equal(outcome.label, hold, offering.id);
      tally.existingHold++;
    }
  }
  assert.deepEqual(tally, { agreed: 25, existingHold: 77, corrected: 2 });
  assert.deepEqual(corrected.sort(), [...yearCollisions.keys()].sort());

  for (const [conflictingId, matchingId] of yearCollisions) {
    const conflict = catalog.offerings.find(offering => offering.id === conflictingId);
    const matching = catalog.offerings.find(offering => offering.id === matchingId);
    assert.equal(conflict.department, '史学科');
    assert.equal(matching.department, '日本文学科');
    assert.equal(conflict.name, matching.name);
    assert.equal(conflict.subjectCode, matching.subjectCode);
    assert.equal(assess(matching, 2).eligibility, 'eligible');
    assert.equal(assess(matching, 2).label, conflict.subjectCode === 'ART300TC' ? '履修可能学年: 2〜4年' : '履修可能学年: 1〜4年');
  }
});

test('course-search year assessment preserves unset affiliation and all eight selected programs', () => {
  const actualPrograms = catalog.programs.filter(program => !program.isCommon);
  assert.equal(actualPrograms.length, 8);
  for (const scope of [null, ...actualPrograms.map(program => program.scopeId)]) {
    const assess = createSearchYearAssessment(catalog, scope, false);
    for (const offering of catalog.offerings) {
      const label = eligibilityYearsLabel(offering, scope, catalog);
      for (const year of [null, 1, 2, 3, 4]) {
        assert.deepEqual(assess(offering, year), {
          label,
          eligibility: year === null ? null : yearEligibility(offering, scope, year, catalog),
        }, `${scope}: ${offering.id}, ${year}`);
      }
    }
  }
});

if (process.env.PLANNER_JP_BASE_AUTHORITY) test('the frozen public authority rejects v6 on reload and in an open old tab', async () => {
  const oldModule = await import(process.env.PLANNER_JP_BASE_AUTHORITY);
  const f = storeFixture(), old = f.open(oldModule.openSameOriginAuthority);
  const original = await old.save(null, initialState(), confirmed);
  const port = f.open();
  const changed = await port.changeJapaneseLiterature(original.raw, pending, confirmed);
  await assert.rejects(old.save(original.raw, initialState(), confirmed));
  assert.notEqual((await f.open(oldModule.openSameOriginAuthority).refresh()).error, null);
  assert.equal(f.values.get(A), changed.raw);
  assert.equal(f.writes.length, 2);
});
