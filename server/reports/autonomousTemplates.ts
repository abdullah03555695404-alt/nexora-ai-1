export const REPORT_DEPARTMENTS=['video','image','website','app','writing','delivery','hr','accounting'] as const;
export type ReportDepartment=typeof REPORT_DEPARTMENTS[number];
export type EvidenceStatus='VERIFIED'|'NOT_CONNECTED'|'NOT_MEASURED'|'BLOCKED'|'FAILED';
export interface MetricValue {value:number|null;unit:string;status:EvidenceStatus;source?:string;}
export interface DepartmentSnapshot {
 department:ReportDepartment;
 status:'COMPLETE'|'PARTIAL'|'BLOCKED'|'NOT_STARTED';
 tasksCreated:MetricValue;
 tasksSucceeded:MetricValue;
 tasksFailed:MetricValue;
 outputs:MetricValue;
 verifiedViews:MetricValue;
 verifiedLikes:MetricValue;
 costMicros:MetricValue;
 quotaUsed:MetricValue;
 quotaLimit:MetricValue;
 completedWork:string[];
 blockedWork:string[];
 nextStep:string|null;
}
export interface TechnicalEvidence {
 files:string[];
 apis:string[];
 limits:string[];
 tests:Array<{name:string;status:'PASS'|'FAIL'|'BLOCKED'|'NOT_RUN';evidence?:string}>;
 notes:string[];
}
export interface AutonomousDailyReport {
 schemaVersion:'1.0';
 reportDay:string;
 generatedAt:string;
 timezone:'Asia/Karachi';
 companyStatus:'COMPLETE'|'PARTIAL'|'BLOCKED';
 humanSummary:{completed:string[];blocked:string[];costAndQuota:string[];nextStep:string};
 technical:{files:string[];apis:string[];limits:string[];tests:TechnicalEvidence['tests'];notes:string[]};
 departments:DepartmentSnapshot[];
 sources:string[];
}
const esc=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const val=(m:MetricValue)=>m.value===null?'نامعلوم':String(m.value)+(m.unit?' '+m.unit:'');
export function buildAutonomousDailyReport(input:Omit<AutonomousDailyReport,'schemaVersion'|'timezone'>):AutonomousDailyReport {
 return {...input,schemaVersion:'1.0',timezone:'Asia/Karachi'};
}
export function renderAutonomousJson(report:AutonomousDailyReport):string{return JSON.stringify(report,null,2);}
export function renderAutonomousText(report:AutonomousDailyReport):string {
 const lines=[`NEXORA AI — روزانہ رپورٹ — ${report.reportDay}`,`حیثیت: ${report.companyStatus}`,'','انسانی خلاصہ',...report.humanSummary.completed.map(x=>`مکمل: ${x}`),...report.humanSummary.blocked.map(x=>`رکا ہوا: ${x}`),...report.humanSummary.costAndQuota.map(x=>`خرچ/کوٹا: ${x}`),`اگلا قدم: ${report.humanSummary.nextStep}`,'','شعبہ وار رپورٹ'];
 for(const d of report.departments)lines.push(`[${d.department}] ${d.status}`,`کام: ${val(d.tasksCreated)} | مکمل: ${val(d.tasksSucceeded)} | ناکام: ${val(d.tasksFailed)}`,`آؤٹ پٹس: ${val(d.outputs)} | Views: ${val(d.verifiedViews)} | Likes: ${val(d.verifiedLikes)}`,`خرچ: ${val(d.costMicros)} | کوٹا: ${val(d.quotaUsed)} / ${val(d.quotaLimit)}`,`اگلا قدم: ${d.nextStep??'متعین نہیں'}`);
 lines.push('','تکنیکی ثبوت',...report.technical.files.map(x=>`فائل: ${x}`),...report.technical.apis.map(x=>`API: ${x}`),...report.technical.limits.map(x=>`حد: ${x}`),...report.technical.tests.map(x=>`ٹیسٹ: ${x.name} — ${x.status}`),...report.technical.notes);
 return lines.join('\n');
}
export function renderAutonomousHtml(report:AutonomousDailyReport):string {
 const dept=report.departments.map(d=>`<tr><td>${esc(d.department)}</td><td>${esc(d.status)}</td><td>${esc(val(d.tasksCreated))}</td><td>${esc(val(d.tasksSucceeded))}</td><td>${esc(val(d.tasksFailed))}</td><td>${esc(val(d.outputs))}</td><td>${esc(val(d.costMicros))}</td><td>${esc(val(d.quotaUsed))} / ${esc(val(d.quotaLimit))}</td></tr>`).join('');
 const tests=report.technical.tests.map(t=>`<li>${esc(t.name)} — ${esc(t.status)} ${esc(t.evidence??'')}</li>`).join('');
 const bullets=(xs:string[])=>xs.map(x=>`<li>${esc(x)}</li>`).join('');
 return `<!doctype html><html lang="ur"><meta charset="utf-8"><title>NEXORA AI ${esc(report.reportDay)}</title><body><h1>NEXORA AI — ${esc(report.reportDay)}</h1><p>حیثیت: ${esc(report.companyStatus)}</p><h2>انسانی خلاصہ</h2><h3>مکمل</h3><ul>${bullets(report.humanSummary.completed)}</ul><h3>رکا ہوا</h3><ul>${bullets(report.humanSummary.blocked)}</ul><h3>خرچ اور کوٹا</h3><ul>${bullets(report.humanSummary.costAndQuota)}</ul><p>اگلا قدم: ${esc(report.humanSummary.nextStep)}</p><h2>شعبہ وار اعداد</h2><table border="1"><thead><tr><th>شعبہ</th><th>حیثیت</th><th>کام</th><th>مکمل</th><th>ناکام</th><th>آؤٹ پٹس</th><th>خرچ</th><th>کوٹا</th></tr></thead><tbody>${dept}</tbody></table><h2>تکنیکی تفصیل</h2><h3>فائلیں</h3><ul>${bullets(report.technical.files)}</ul><h3>APIs</h3><ul>${bullets(report.technical.apis)}</ul><h3>حدود</h3><ul>${bullets(report.technical.limits)}</ul><h3>ٹیسٹ</h3><ul>${tests}</ul><h3>نوٹس</h3><ul>${bullets(report.technical.notes)}</ul><p>Sources: ${report.sources.map(esc).join('; ')}</p></body></html>`;
}
