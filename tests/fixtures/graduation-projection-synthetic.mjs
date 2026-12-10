import { catalog } from '../../src/planner/catalog/catalog.ts';
import { initialState } from '../../src/planner/backup/storage.ts';
import { initialGraduationProfile } from '../../src/planner/graduation/graduationProfile.ts';
import { importPreview, applyImport } from '../../src/planner/gradeImport/gradeImportApply.ts';
import { calculateGraduationProgress } from '../../src/planner/graduation/graduationProgress.ts';
import { deriveOfficialGraduationFacts } from '../../src/planner/graduation/officialGraduationFacts.ts';
import { sameOriginImportedRows } from '../../src/planner/candidate2026/sameOriginAuthority.ts';
export const health = catalog.offerings.find(o=>o.id==='debf7f03-4af5-45ee-b815-065c230b1a74');
export const en = catalog.offerings.filter(o=>o.mappingIds.includes('740cce61-61ab-48bb-ad52-5a404b4940b8')&&o.resolutionStatus==='matched'&&o.method==='schooling'&&o.credits===1);
const noSlot={rawYear:'',year:null,rawTerm:'',term:null,rawDate:'',date:null,rawCredits:'',credits:null,rawGrade:'',grade:null};
const v=value=>({raw:value===null?'':String(value),value});
export const slot=(year,term,day,credits)=>({ ...noSlot, rawYear:String(year), year:String(year), rawTerm:term, term,rawDate:day?.replaceAll('-','/')??'',date:day,rawCredits:credits===null?'':String(credits),credits,rawGrade:credits?'A':'',grade:credits?'A':null});
export const course=(rawName,categoryRaw,composition,earned,schooling,slots)=>({rawName,categoryRaw,compositionCredits:v(composition),earnedCredits:v(earned),schoolingCredits:v(schooling),recognizedExemption:v(null),additionalEnrollment:v(null),reports:Array.from({length:4},()=>({raw:'',status:'none',date:null})),creditExam:{rawDate:'',date:null,rawCredits:'',credits:null,rawGrade:'',grade:null,pendingMarker:false},schoolings:[slots[0]??noSlot,slots[1]??noSlot]});
export const fixture=(...courses)=>({schemaVersion:1,source:'hosei_web_learning_grade_table',capturedAt:'2026-12-09T00:00:00Z',courses});
export const profile={...initialGraduationProfile(),admissionType:'first_year',admissionYear:2026,currentStudyYear:1,curriculumApplicability:'current_2026'};
export const scope=catalog.programs.find(p=>p.department==='経済学科').scopeId;
export const ms=(o,status='in_progress',amount)=>({offeringId:o.id,status,plannedYear:2026,plannedTerm:o.period,studyYear:1,earnedOrder:null,...(amount===undefined?{}:{creditContribution:amount})});
export function importState(...courses){
 const state={...initialState(),selectedScopeId:scope,graduationProfile:profile};
 const units=importPreview(fixture(...courses),catalog.offerings);
 return applyImport(state,units,catalog.offerings);
}
export function calc(state){
 return calculateGraduationProgress(state.items,catalog,scope,[], 'not_selected',state.importedStudyRecords,state.importedCourseAchievements,profile);
}
export {catalog,initialState,deriveOfficialGraduationFacts,sameOriginImportedRows};
