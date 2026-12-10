import assert from 'node:assert/strict';
import test from 'node:test';
import {catalog, initialState, profile, scope, importState, course, slot, ms, health, en, calc, sameOriginImportedRows} from './fixtures/graduation-projection-synthetic.mjs';
const english = (name, term, date, earned=1, schooling=1) => course(name,'外国語',1,earned,schooling,[slot(2026,term,date,earned)]);
const e1=english('英語Ｓ［５］','秋','2026-11-01');
const e2=english('英語Ｓ［６］','冬','2026-12-04');
const combined=course('英語S','外国語',1,2,2,[slot(2026,'秋','2026-11-01',1),slot(2026,'冬','2026-12-04',1)]);
const h=course('健康・スポーツ科学概論','保健体育',2,0,0,[slot(2026,'メ',null,null)]);
const physical=z=>z.cards.find(x=>x.requirementId==='group-physical');
const foreign=z=>z.cards.find(x=>x.requirementId==='group-foreign');
test('manual health is reference only; two offerings of the same curriculum course are not two PE requirements',()=>{
 const other=catalog.offerings.find(o=>o.id!==health.id&&o.curriculumCourseId===health.curriculumCourseId);
 for(const items of [[ms(health)],[ms(health),ms(other)]]){
   const card=physical(calc({...initialState(),items}));
   assert.equal(card.earned,0);
   assert.equal(card.inProgress,2);
   assert.equal(card.status,'unsatisfied');
 }
});
test('unambiguously distinct native English S credits are additive, not a completed four-credit language',()=>{
 for(const state of [importState(e1,e2),importState(combined)]){
   const z=calc(state), f=foreign(z), detail=f.details.find(d=>d.label==='英語');
   assert.deepEqual([f.earned,detail.earned,detail.schooling,f.status],[2,2,2,'unsatisfied']);
   assert.deepEqual(state.importedCourseAchievements.map(x=>x.earnedCreditsTotal), state.importedCourseAchievements.length===1?[2]:[1,1]);
 }
});
test('single manual/import controls and mixed-language completion',()=>{
 for(const s of [importState(e1),{...initialState(),items:[ms(en[0],'earned')]}]){
   assert.equal(foreign(calc(s)).details[0].earned,1);
 }
 const german=catalog.offerings.find(o=>o.credits===2&&o.method==='correspondence'&&o.resolutionStatus==='matched'&&o.mappingIds.some(id=>catalog.mappings.find(m=>m.mappingId===id)?.field==='独語'));
 assert.notEqual(foreign(calc({...importState(e1,e2),items:[ms(german,'earned')]})).status,'satisfied');
});


test('English S requires a confirmed, independent native award for every included credit',()=>{
 const samePeriod=english('英語Ｓ［６］','秋','2026-11-12');
 const unknownSchooling=english('英語Ｓ［６］','冬','2026-12-04',1,null);
 const mixedDelivery=course('英語S','外国語',1,2,2,[slot(2026,'秋','2026-11-01',1),slot(2026,'メ','2026-12-04',1)]);
 const unknownDelivery={...mixedDelivery,schoolings:[mixedDelivery.schoolings[0],slot(2026,'不明','2026-12-04',1)]};
 const attributionMismatch=course('英語S','外国語',1,2,2,[slot(2026,'秋','2026-11-01',1)]);
 for(const [state, expected] of [
   [importState(e1,samePeriod),[0,0,'unknown']],
   [importState(e1,unknownSchooling),[1,1,'unknown']],
   [importState(mixedDelivery),[2,2,'unsatisfied']],
   [importState(unknownDelivery),[0,0,'unknown']],
   [importState(attributionMismatch),[0,0,'unknown']],
 ]){
   const z=calc(state), detail=foreign(z).details[0];
   assert.deepEqual([detail.earned,detail.schooling,foreign(z).status],expected);
   assert.ok(state.importedCourseAchievements.some(r=>r.earnedCreditsTotal>0),'source totals retained');
 }
 const valid=importState(e1,e2);
 const dup={...valid, importedCourseAchievements:[...valid.importedCourseAchievements,valid.importedCourseAchievements[0]]};
 assert.equal(foreign(calc(dup)).details[0].earned,2);
 const mixed={...valid,items:[ms(en[0],'earned')]};
 assert.equal(foreign(calc(mixed)).details[0].earned,2);
 const changed={...valid, importedStudyRecords:valid.importedStudyRecords.map((r,i)=>i===0?{...r,date:'2026-11-29'}:r)};
 assert.equal(foreign(calc(changed)).status,'unknown');
});
test('English S plus English correspondence can complete the requirement; another language cannot',()=>{
 const courseT=catalog.offerings.find(o=>o.name==='英語２' && o.method==='correspondence')??catalog.offerings.find(o=>o.credits===2&&o.method==='correspondence'&&o.resolutionStatus==='matched'&&o.mappingIds.some(id=>catalog.mappings.find(m=>m.mappingId===id)?.field==='英語'));
 const state=importState(e1,e2);
 const z=calc({...state,items:[ms(courseT,'earned')]});
 assert.deepEqual([foreign(z).details[0].earned,foreign(z).details[0].schooling,foreign(z).status],[4,2,'satisfied']);
 const four=importState(e1,e2,english('英語Ｓ［７］','夏','2026-08-18'),english('英語Ｓ［１］','春','2026-06-20'));
 assert.deepEqual([foreign(calc(four)).details[0].earned,foreign(calc(four)).status],[4,'satisfied']);
 const past=course('英語Ｓ［７］','外国語',1,1,1,[slot(2025,'秋','2025-11-12',1)]);
 assert.equal(foreign(calc(importState(e1,past))).details[0].earned,2);
});
test('PE media projection is reference-only, deduplicated, and holds unverified input', async()=>{
 const {commonMediaInProgressReferences,managedImportedMedia} = await import('../src/planner/gradeImport/importedAchievementCalculations.ts');
 const {calculateGraduationProgress} = await import('../src/planner/graduation/graduationProgress.ts');
 const offerings = new Map(catalog.offerings.map(o=>[o.id,o]));
 const state=importState(h);
 const source=state.importedCourseAchievements[0];
 const meta={lifecycleStatus:'in_progress',plannedYear:2026,plannedTerm:health.period,studyYear:1};
 state.importedCourseUserMeta={[source.id]:meta};
 const simulate=(s,held=new Set(),useManaged=false,heldRecords=new Set())=>{
   const view=sameOriginImportedRows(s,offerings,[]);
   const managed=useManaged?managedImportedMedia(s.importedCourseAchievements,s.importedStudyRecords,s.importedCourseUserMeta,offerings).media:view.managed.media;
   const extra=commonMediaInProgressReferences(s,catalog,managed,useManaged?[]:view.independent,held,heldRecords);
   const z=calculateGraduationProgress(s.items,catalog,scope,[], 'not_selected',s.importedStudyRecords,s.importedCourseAchievements,s.graduationProfile,null,{},[],extra);
   return [physical(z).inProgress,physical(z).earned,z.referenceProgress.map(x=>x.earned)];
 };
 assert.deepEqual(simulate(state),[2,0,[0,0]]);
 assert.deepEqual(simulate({...state,items:[ms(health)]}),[2,0,[0,0]]);
 assert.deepEqual(simulate(state,new Set(),false,new Set(state.importedStudyRecords.map(r=>r.id))),[0,0,[0,0]]);
 assert.deepEqual(simulate({...state,importedCourseUserMeta:{[source.id]:{...meta,lifecycleStatus:null}}}),[0,0,[0,0]]);
 assert.equal(simulate({...state,importedCourseAchievements:[{...source,earnedCreditsTotal:null}]})[0],0);
 assert.equal(simulate({...state,importedCourseAchievements:[{...source,earnedCreditsTotal:2,schoolingCreditsTotal:2}]})[0],0);
 assert.equal(simulate({...state,importedCourseAchievements:[source,{...source,id:'second-source'}]})[0],0);
 assert.equal(simulate({...state,importedStudyRecords:state.importedStudyRecords.map(r=>({...r,yearSource:'manual',academicYear:2025}))})[0],0);
 const managed={...state, importedStudyRecords:[], importedCourseAchievements:[{...source, selectedOfferingId:health.id, selectionSource:'manual', offeringMatch:'exact_unique'}]};
 assert.deepEqual(simulate(managed,new Set(),true),[2,0,[0,0]]);
 assert.deepEqual(simulate(managed,new Set([health.id]),true),[0,0,[0,0]]);
 for(const status of ['planned','waiting','dropped','failed']){
   const item={...ms(health,status)};
   assert.equal(physical(calc({...initialState(),items:[item]})).inProgress,0);
 }
 const before=JSON.stringify(state);
 simulate(state);
 assert.equal(JSON.stringify(state),before);
});

test('independent Social Studies media projects the 2-credit component, not the 4-credit Course',async()=>{
 const {commonMediaInProgressReferences}=await import('../src/planner/gradeImport/importedAchievementCalculations.ts');
 const {calculateGraduationProgress}=await import('../src/planner/graduation/graduationProgress.ts');
 const state=importState(course('社会学','一般教育（社会）',4,0,0,[slot(2026,'メ',null,null)]));
 const offerings=new Map(catalog.offerings.map(o=>[o.id,o]));
 const view=sameOriginImportedRows(state,offerings,[]);
 assert.equal(view.independent.length,1);
 assert.equal(state.items.length,0);
 const refs=commonMediaInProgressReferences(state,catalog,view.managed.media,view.independent,new Set(),new Set());
 assert.deepEqual([...refs.values()],[2]);
 const showing=(items)=>calculateGraduationProgress(items,catalog,scope,[], 'not_selected',state.importedStudyRecords,state.importedCourseAchievements,profile,null,{},[],refs);
 for(const items of [[],[ms(catalog.offerings.find(o=>o.name==='社会学(後期メディア)'))]]){
   const z=showing(items);
   const c=z.cards.find(c=>c.requirementId==='group-general');
   assert.equal(c.earned,0);
   assert.equal(c.inProgress,2);
   assert.equal(c.details.find(d=>d.label==='社会').inProgress,2);
   assert.deepEqual(z.referenceProgress.map(r=>r.earned),[0,0]);
 }
 const wrong={...catalog,offerings:[...catalog.offerings,{...catalog.offerings.find(o=>o.name==='社会学(後期メディア)'),id:'synthetic-competing-offering'}]};
 assert.equal(commonMediaInProgressReferences(state,wrong,[],view.independent,new Set(),new Set()).size,0);
});

test('public-course limit, thesis status and geography exclusion keep their separate paths',async()=>{
 const {publicCourseLimitFor,evaluatePublicCourseLimit}=await import('../src/planner/graduation/publicCourseRules.ts');
 const {calculateGraduationProgress}=await import('../src/planner/graduation/graduationProgress.ts');
 for(const p of catalog.programs.filter(p=>!p.isCommon)){
   const limit=publicCourseLimitFor(catalog,p.scopeId);
   if(!limit) continue;
   const open=Array.from({length:limit.maxCourses+1},(_,i)=>({id:String(i),title:'合成公開科目',status:'earned',credits:2}));
   open.push({id:'planned',title:'合成予定',status:'planned',credits:2});
   const v=evaluatePublicCourseLimit(open,limit);
   assert.deepEqual([v.countedCredits,v.excludedCredits,v.plannedCredits],[limit.maxCredits,2,2]);
 }
 const hist=catalog.programs.find(x=>x.department==='史学科');
 const no=calculateGraduationProgress([],catalog,hist.scopeId,[],'selected',[],[],profile,{selection:'selected',status:'in_progress'});
 const yes=calculateGraduationProgress([],catalog,hist.scopeId,[],'selected',[],[],profile,{selection:'selected',status:'earned'});
 const thesis=z=>z.cards.find(c=>c.ruleType==='thesis_progress');
 assert.deepEqual([thesis(no).earned,thesis(no).status],[0,'unsatisfied']);
 assert.deepEqual([thesis(yes).earned,thesis(yes).status],[8,'satisfied']);
 const geo=catalog.programs.find(x=>x.department==='地理学科');
 const field=catalog.offerings.find(o=>o.name.startsWith('現地研究')&&o.resolutionStatus==='matched');
 const legal=catalog.programs.find(x=>x.department==='法律学科');
 const cross=calculateGraduationProgress([ms(field,'earned')],catalog,legal.scopeId,[],'not_selected',[],[],profile);
 assert.ok(!cross.cards.some(x=>x.label.includes('現地研究')));
 const zero=calculateGraduationProgress([{...ms(field,'earned'),courseCreditContribution:0}],catalog,geo.scopeId,[],'selected',[],[],profile);
 assert.equal(zero.referenceProgress.find(r=>r.id==='overall-reference-progress').earned,0);
});

test('confirmed recognition and exemptions keep different quantities',async()=>{
 const {officialRecognitionPrefill}=await import('../src/planner/graduation/graduationProfile.ts');
 const {calculateGraduationProgress}=await import('../src/planner/graduation/graduationProgress.ts');
 const admissionType='bachelor_admission';
 const exempt={...profile,admissionType,recognizedCredits:officialRecognitionPrefill(admissionType)};
 const z=calculateGraduationProgress([],catalog,scope,[],'not_selected',[],[],exempt);
 assert.deepEqual([physical(z).earned,physical(z).status,foreign(z).earned,foreign(z).status],[0,'satisfied',0,'satisfied']);
 assert.equal(z.referenceProgress.find(r=>r.id==='overall-reference-progress').earned,0);
 assert.equal(z.referenceProgress.find(r=>r.id==='schooling-reference-progress').earned,15);
 const transfer='transfer_second_year';
 const known={...profile,admissionType:transfer,recognizedCredits:officialRecognitionPrefill(transfer)};
 const t=calculateGraduationProgress([],catalog,scope,[],'not_selected',[],[],known);
 assert.equal(t.cards.find(c=>c.requirementId==='group-general').earned,24);
 const schooling=t.referenceProgress.find(r=>r.id==='schooling-reference-progress');
 assert.deepEqual([schooling.earned,schooling.recognizedCredits,schooling.status],[0,null,'unknown']);
});
