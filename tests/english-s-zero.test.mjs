import assert from 'node:assert/strict';
import test from 'node:test';
import {catalog, profile, scope, fixture, importState, course, slot, ms, calc} from './fixtures/graduation-projection-synthetic.mjs';
import {deriveOfficialGraduationFacts, officialFactCreditState} from '../src/planner/graduation/officialGraduationFacts.ts';
import {calculateGraduationProgress} from '../src/planner/graduation/graduationProgress.ts';
import {applyImport, importPreview} from '../src/planner/gradeImport/gradeImportApply.ts';

const english = (n, year, term, date, earned=1, schooling=earned, detail=earned) =>
  course('英語Ｓ［'+n+'］','外国語',1,earned,schooling,[slot(year,term,date,detail)]);
const spring=english('５',2026,'春','2026-06-07');
const summer=english('６',2026,'夏','2026-08-19');
const zero=english('７',2025,'春',null,0,0,null);
const zero2=english('８',2026,'冬',null,0);
const zeroFailed=structuredClone(zero);
Object.assign(zeroFailed.schoolings[0],slot(2025,'春','2025-06-12',0),{rawGrade:'D',grade:'D'});
const output = (state, graduation=calc(state)) => {
  const foreign=graduation.cards.find(c=>c.requirementId==='group-foreign');
  const en=foreign.details.find(d=>d.label==='英語');
  return [en.earned,en.schooling,foreign.status];
};
const facts = state => deriveOfficialGraduationFacts(state.importedCourseAchievements,state.importedStudyRecords,catalog,scope,profile);
function correspondence(language) {
  return catalog.offerings.find(o=>o.resolutionStatus==='matched'&&o.method==='correspondence'&&o.credits===2
    && o.mappingIds.some(id=>catalog.mappings.some(m=>m.mappingId===id&&m.category==='外国語'&&m.field===language)));
}
function importInto(state, rows) {
  return applyImport(state,importPreview(fixture(...rows),catalog.offerings,
    state.importedStudyRecords,state.importedCourseAchievements),catalog.offerings);
}

test('explicit independent 0/0 preserves known English S and does not supply schooling',()=>{
  for(const [rows,expected] of [
    [[spring,zero], [1,1,'unsatisfied']],
    [[spring,summer,zero], [2,2,'unsatisfied']],
    [[spring,summer,zeroFailed], [2,2,'unsatisfied']],
    [[zero,zero2], [0,0,'unsatisfied']],
  ]){
    const s=importState(...rows), original=JSON.stringify(s);
    assert.deepEqual(output(s),expected);
    assert.deepEqual(output({...s,importedCourseAchievements:s.importedCourseAchievements.toReversed(),
      importedStudyRecords:s.importedStudyRecords.toReversed()}),expected);
    assert.equal(JSON.stringify(s),original);
    assert.deepEqual(facts(s).allocations.map(a=>a.credits),[expected[0]]);
  }
  const two=importState(spring,summer,zero);
  assert.deepEqual(output({...two,items:[ms(correspondence('英語'),'earned')]}),[4,2,'satisfied']);
  for(const language of ['独語','仏語']){
    assert.deepEqual(output({...two,items:[ms(correspondence(language),'earned')]}),[2,2,'unsatisfied']);
  }
});

test('registration replay and cancellation do not manufacture an award or replace raw input',()=>{
  const original=importState(spring,summer);
  const first=importInto(original,[spring,summer,zero]);
  const repeat=importInto(first,[spring,summer,zero]);
  assert.equal(first.importedCourseAchievements.length,3);
  assert.deepEqual(repeat,first);
  const raw=JSON.stringify(first);
  const pending=importPreview(fixture(spring,summer,zero2),catalog.offerings,first.importedStudyRecords,first.importedCourseAchievements);
  assert.ok(pending.some(x=>x.selected&&!x.sourceDuplicate));
  assert.equal(JSON.stringify(first),raw);
  assert.deepEqual(output(first),[2,2,'unsatisfied']);
});

test('mixed hold reasons include unknown, overlaps, conflicting amounts, modified details and recognition',()=>{
  const overlap=english('７',2026,'春',null,0);
  const springWithUnawardedSlot=structuredClone(spring);
  springWithUnawardedSlot.schoolings[1]=slot(2025,'春',null,0);
  for(const rows of [[springWithUnawardedSlot,zero],[zero,springWithUnawardedSlot]]){
    assert.deepEqual(output(importState(...rows)),[1,1,'unsatisfied']);
  }
  const unsupported=english('７',2025,'不明',null,0);
  const unknown=english('７',2025,'春',null,null,null,null);
  const unknownSchooling=english('７',2025,'春',null,0,null,null);
  const positive=english('７',2025,'春','2025-06-01',0,0,1);
  const pending=english('７',2025,'春','2025-06-01',0,0,0);
  const recognize={...zero,recognizedExemption:{raw:'1',value:1}};
  const additional={...zero,additionalEnrollment:{raw:'1',value:1}};
  for(const row of [overlap,unsupported]){
    assert.deepEqual(output(importState(spring,row)),[1,1,'unsatisfied']);
  }
  for(const row of [unknown,unknownSchooling,positive,pending,recognize,additional]){
    const s=importState(spring,row);
    assert.deepEqual(facts(s).allocations.map(a=>a.credits),[1],JSON.stringify(row));
    assert.deepEqual(output(s),[1,1,'unknown']);
  }
  const clean=importState(spring,zero);
  const rawZero=clean.importedCourseAchievements.find(r=>r.earnedCreditsTotal===0);
  const noDetail={...clean,importedStudyRecords:clean.importedStudyRecords.filter(r=>r.sourceCourseId!==rawZero.id)};
  assert.deepEqual(output(noDetail),[1,1,'unsatisfied']);
  const wrongDetails={...clean,importedStudyRecords:clean.importedStudyRecords.map(r=>r.sourceCourseId===rawZero.id?{...r,academicYear:2024}:r)};
  assert.deepEqual(output(wrongDetails),[1,1,'unknown']);
  const conflict={...clean,importedCourseAchievements:[...clean.importedCourseAchievements,{...rawZero,schoolingCreditsTotal:1}]};
  assert.deepEqual(output(conflict),[0,0,'unknown']);
  const old={...profile,curriculumApplicability:'legacy_or_transition'};
  assert.deepEqual(output(clean,calculateGraduationProgress(clean.items,catalog,scope,[],'not_selected',
    clean.importedStudyRecords,clean.importedCourseAchievements,old)),[0,0,'unknown']);
});

test('all-zero contradiction differs from verified zero; D with a positive award is held',()=>{
  const inconsistent=english('９',2024,'冬','2024-12-01',0,0,1);
  const dPositive=english('９',2024,'冬','2024-12-01',1);
  Object.assign(dPositive.schoolings[0],{grade:'D',rawGrade:'D'});
  assert.deepEqual(output(importState(zero,zero2)),[0,0,'unsatisfied']);
  for(const [s,expected] of [
    [importState(zero,inconsistent),[0,0,'unknown']],
    [importState(inconsistent),[0,0,'unknown']],
    [importState(dPositive),[0,0,'unknown']],
    [importState(spring,dPositive),[1,1,'unknown']],
  ]){
    assert.deepEqual(output(s),expected);
    const f=facts(s).facts.find(row=>row.candidateMappingIds.includes('740cce61-61ab-48bb-ad52-5a404b4940b8'));
    assert.ok(f && !officialFactCreditState(f).allZero && f.allocation.kind==='unknown');
  }
});

test('the graduation cap retains four proven S while the source keeps all five',()=>{
  const group1=course('英語Ｓ［１］','外国語',1,2,2,[slot(2024,'春','2024-05-30',1),slot(2024,'夏','2024-08-19',1)]);
  const group2=course('英語Ｓ［２］','外国語',1,2,2,[slot(2025,'秋','2025-10-02',1),slot(2025,'冬','2026-02-04',1)]);
  assert.deepEqual(output(importState(group1,group2,zero)),[4,4,'satisfied']);
  const over=english('３',2026,'冬','2027-01-12');
  const saved=importState(group1,group2,zero,over);
  assert.deepEqual(output(saved),[4,4,'satisfied']);
  const verified=facts(saved).facts.find(f=>f.englishSchoolingEvidence);
  assert.equal(verified.englishSchoolingEvidence.verifiedSourceCredits,5);
  assert.deepEqual(verified.sourceRows.map(r=>r.earnedCreditsTotal).sort(),[0,1,2,2]);
});
