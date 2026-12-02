export function createWorker(html, seed) {
 const seedTodos={};
 const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
 function postingUrl(value){
  try{
   const url=new URL(value);
   const host=url.host.replace(/^www\./i,'');
   const path=url.pathname.replace(/\/$/,'');
   const rallit=host==='rallit.com'&&path.match(/^\/positions\/(\d+)(?:\/|$)/);
   if(rallit)return host+'/positions/'+rallit[1];
   for(const key of [...url.searchParams.keys()]){
    if(/^utm_|^(?:fbclid|gclid)$/i.test(key))url.searchParams.delete(key);
   }
   url.searchParams.sort();
   return host+path+url.search;
  }catch{return String(value);}
 }
 const samePosting=(a,b)=>[a.url,a.applyUrl].filter(Boolean).some(url=>[b.url,b.applyUrl].filter(Boolean).some(other=>postingUrl(url)===postingUrl(other)));
 function applicationsWithRecordedCandidates(data,recorded){
  const applications=[...data.applications];
  for(const application of Object.values(recorded)){
   if(!applications.some(a=>a.id===application.id||samePosting(a,application)))applications.unshift(application);
  }
  return applications;
 }
 function deadlineClosure(candidate, now){
  const match=String(candidate.deadline||'').trim().match(/^(\d{4}-\d{2}-\d{2})(?:[ T]([01]\d|2[0-3]):([0-5]\d))?(?=\s*(?:·|$))/);
  if(!match)return null;
  const [,date,hour,minute]=match;
  const time=hour?hour+':'+minute+':00':'23:59:59';
  const end=Date.parse(date+'T'+time+'+09:00');
  if(!Number.isFinite(end)||new Date(end+9*3600000).toISOString().slice(0,10)!==date||now<=end+(hour?59999:999))return null;
  return {candidate,closedOn:date,reason:'접수 기한 경과'};
 }
 function archiveStatement(db,entries,preserveExisting=false){
  const first=preserveExisting?"excluded.value":"career_records.value";
  const second=preserveExisting?"career_records.value":"excluded.value";
  return db.prepare(`INSERT INTO career_records(key,value) VALUES('closedCandidates',?) ON CONFLICT(key) DO UPDATE SET value=json_patch(${first},${second})`).bind(JSON.stringify(entries));
 }
 function expiredCandidates(candidates,now){
  return Object.fromEntries(candidates.map(item=>[item.id,deadlineClosure(item,now)]).filter(([,record])=>record));
 }
 const koreaDate=date=>date.toISOString().slice(0,10);
 function applicationRecord(id,posting,source,applied='미확인'){
  const now=new Date();
  const localDate=new Date(now.getTime()+9*60*60*1000);
  const followUp=new Date(localDate);
  followUp.setUTCDate(followUp.getUTCDate()+7);
  return {
   id:'candidate-'+id,company:posting.company,role:posting.role,platform:posting.platform,
   url:posting.url,applyUrl:posting.applyUrl,status:'접수',flag:'',
   applied,checkedAt:now.toISOString(),checkDate:koreaDate(followUp),interview:null,result:null,
   source:koreaDate(localDate)+' '+source,nextAction:'접수 확인과 전형 안내를 확인합니다.',documents:'제출 서류 미확인',
   referenceLinks:[{label:'지원한 공고 원문',url:posting.url}]
  };
 }
 async function saveApplication(db,id,application){
  const path='$."'+id+'"';
  const value=JSON.stringify(application);
  await db.prepare("INSERT INTO career_records(key,value) VALUES('candidateApplications',json_object(?,json(?))) ON CONFLICT(key) DO UPDATE SET value=json_insert(career_records.value,?,json(?))").bind(id,value,path,value).run();
 }
 return {async fetch(req,env,ctx){
  const u=new URL(req.url);
  if(u.pathname===interviewFeedbackPath||u.pathname.startsWith(interviewFeedbackPath+'/')){
   return handleInterviewFeedback(req,env,ctx,u);
  }
  const visitorId=req.headers.get('oai-authenticated-user-id');
  const skippedKey=visitorId?'skippedCandidates:'+visitorId:null;
  const interviewKey=visitorId?'interviewSchedules:'+visitorId:null;
  const candidateReviewKey=visitorId?'candidateReviews:'+visitorId:null;
  if(!u.pathname.startsWith('/api/')) return new Response(html,{headers:{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store'}});
  try {
   if(req.method==='GET'&&u.pathname==='/api/state'){
    const rows=await env.DB.prepare('SELECT key,value FROM career_records').all();
    const records=Object.fromEntries(rows.results.map(r=>[r.key,JSON.parse(r.value)]));
    const data=JSON.parse(JSON.stringify(records.snapshot||seed));
    data.applications=applicationsWithRecordedCandidates(data,records.candidateApplications||{});
    const applied=candidate=>data.applications.some(application=>samePosting(candidate,application)||application.id==='candidate-'+candidate.id);
    const expired=expiredCandidates(data.candidates,Date.now());
    data.candidates=data.candidates.filter(candidate=>!expired[candidate.id]&&!applied(candidate));
    const open=data.candidates;
    const closedCandidates=Object.values({...expired,...records.closedCandidates})
     .filter(({candidate})=>!applied(candidate)&&!open.some(item=>item.id===candidate.id||samePosting(item,candidate)));
    const closedIds=new Set(closedCandidates.map(({candidate})=>String(candidate.id)));
    const pendingCandidates=(data.candidateVerificationPending||[]).filter(candidate=>
     !applied(candidate)&&!closedIds.has(String(candidate.id))
     &&!closedCandidates.some(record=>samePosting(record.candidate,candidate))
     &&!open.some(item=>item.id===candidate.id||samePosting(item,candidate)));
    const applicationStatuses=records.applicationStatuses||{};
    for(const a of data.applications){const v=applicationStatuses[a.id];if(v){a.status=v.status;a.statusNote=v.note;a.statusUpdatedAt=v.updatedAt;a.result=/탈락|불합격|최종합격|철회/.test(v.status)?v.status:null;if(/탈락|불합격|철회/.test(v.status)){a.interview=null;a.nextAction='전형 종료. 제출 서류와 확인된 피드백을 보관합니다.';}}}
    const skippedCandidates=Object.fromEntries(Object.entries(records[skippedKey]||{}).filter(([id,{candidate}])=>
     !closedIds.has(id)&&!applied(candidate)));
    const interviewSchedules=interviewKey?records[interviewKey]||{}:{};
    return json({data,reviews:records.reviews||{},links:records.links||{},requests:records.requests||{},todos:records.todos||seedTodos,applicationStatuses,listOrders:records.listOrders||{},profileProgress:records.profileProgress||{},skippedCandidates,closedCandidates,pendingCandidates,candidateReviews:candidateReviewKey?records[candidateReviewKey]||{}:{},canManageSkipped:!!visitorId,interviewSchedules,canManageInterviews:!!interviewKey});
   }
   if(req.method!=='PUT')return json({error:'허용되지 않은 요청'},405);
   if(req.headers.get('Origin')&&req.headers.get('Origin')!==u.origin)return json({error:'다른 출처의 요청'},403);
   const text=await req.text();if(text.length>500000)return json({error:'입력이 너무 큽니다'},413);
   const body=JSON.parse(text);
   const orderMatch=u.pathname.match(/^\/api\/list-order\/(applications|candidates|todos)$/);
   if(orderMatch){
    const ids=body?.ids;
    if(!Array.isArray(ids)||ids.length>5000||!ids.every(id=>typeof id==='string'&&/^[\w-]{1,110}$/.test(id))||new Set(ids).size!==ids.length){
     return json({error:'목록 순서를 확인해 주세요.'},400);
    }
    const list=orderMatch[1],value=JSON.stringify(ids);
    await env.DB.prepare("INSERT INTO career_records(key,value) VALUES('listOrders',json_object(?,json(?))) ON CONFLICT(key) DO UPDATE SET value=json_set(career_records.value,?,json(?))").bind(list,value,'$.'+list,value).run();
    return json({ok:true});
   }
   const interviewMatch=u.pathname.match(/^\/api\/interviews\/(\d+|candidate-[\w-]{1,100})$/);
   if(interviewMatch){
    if(!interviewKey)return json({error:'ChatGPT 로그인 후 면접 일정을 저장할 수 있습니다.'},401);
    const {date,time,location='',note=''}=body||{};
    if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||koreaDate(new Date(date))!==date
      ||typeof time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
      ||typeof location!=='string'||location.length>500||typeof note!=='string'||note.length>2000){
     return json({error:'면접 날짜와 시간, 장소 및 메모를 확인해 주세요.'},400);
    }
    const id=interviewMatch[1];
    const rows=await env.DB.prepare("SELECT key,value FROM career_records WHERE key IN ('snapshot','candidateApplications','applicationStatuses')").all();
    const records=Object.fromEntries(rows.results.map(row=>[row.key,JSON.parse(row.value)]));
    const app=applicationsWithRecordedCandidates(records.snapshot||seed,records.candidateApplications||{}).find(item=>String(item.id)===id);
    if(!app)return json({error:'등록된 지원이 아닙니다.'},404);
    if(/탈락|불합격|최종합격|철회/.test(records.applicationStatuses?.[id]?.status||app.status)){
     return json({error:'종료된 전형입니다.'},409);
    }
    const value=JSON.stringify({date,time,location:location.trim(),note:note.trim()});
    await env.DB.prepare("INSERT INTO career_records(key,value) VALUES(?,json_object(?,json(?))) ON CONFLICT(key) DO UPDATE SET value=json_set(career_records.value,?,json(?))").bind(interviewKey,id,value,'$."'+id+'"',value).run();
    return json({ok:true});
   }
   if(u.pathname==='/api/manual-applications'){
    if(!visitorId)return json({error:'ChatGPT 로그인 후 지원 기록을 등록할 수 있습니다.'},401);
    const {company,role,platform,url,applied=''}=body||{};
    if(![company,role,platform].every(value=>typeof value==='string'&&value.trim()&&value.trim().length<=160)
      ||typeof url!=='string'||url.length>2000||typeof applied!=='string'
      ||(applied&&(!/^\d{4}-\d{2}-\d{2}$/.test(applied)||!Number.isFinite(Date.parse(applied))||koreaDate(new Date(applied))!==applied||applied>koreaDate(new Date(Date.now()+9*60*60*1000))))){
     return json({error:'회사, 직무, 지원 채널, 공고 링크와 지원일을 확인해 주세요.'},400);
    }
    let parsed;
    try{parsed=new URL(url.trim());}catch{return json({error:'공고 링크를 확인해 주세요.'},400);}
    if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password)return json({error:'http 또는 https 공고 링크를 입력해 주세요.'},400);
    const posting={company:company.trim(),role:role.trim(),platform:platform.trim(),url:parsed.href};
    const rows=await env.DB.prepare("SELECT key,value FROM career_records WHERE key IN ('snapshot','candidateApplications')").all();
    const records=Object.fromEntries(rows.results.map(row=>[row.key,JSON.parse(row.value)]));
    if(applicationsWithRecordedCandidates(records.snapshot||seed,records.candidateApplications||{}).some(item=>samePosting(item,posting))){
     return json({error:'이미 지원 현황에 있는 공고입니다.'},409);
    }
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(postingUrl(parsed.href)));
    const id='manual-'+Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
    const application=applicationRecord(id,posting,'지원 기록 직접 등록',applied||'미확인');
    await saveApplication(env.DB,id,application);
    return json({ok:true,id:application.id});
   }
   const candidateReviewMatch=u.pathname.match(/^\/api\/candidate-reviews\/([\w-]{1,100})$/);
   if(candidateReviewMatch){
    if(!candidateReviewKey)return json({error:'ChatGPT 로그인 후 검토 상태를 저장할 수 있습니다.'},401);
    if(!['미검토','검토 중','지원 예정'].includes(body.status)||typeof body.note!=='string'||body.note.length>5000)return json({error:'검토 상태와 메모를 확인해 주세요.'},400);
    const rows=await env.DB.prepare("SELECT key,value FROM career_records WHERE key IN ('snapshot',?)").bind(skippedKey).all();
    const records=Object.fromEntries(rows.results.map(row=>[row.key,JSON.parse(row.value)]));
    const data=records.snapshot||seed,id=candidateReviewMatch[1];
    const candidate=[...data.candidates,...(data.candidateVerificationPending||[])].find(item=>item.id===id)||records[skippedKey]?.[id]?.candidate;
    if(!candidate)return json({error:'등록된 지원 후보가 아닙니다.'},404);
    const value=JSON.stringify({status:body.status,note:body.note.trim(),updatedAt:new Date().toISOString()}),path='$."'+id+'"';
    await env.DB.prepare("INSERT INTO career_records(key,value) VALUES(?,json_object(?,json(?))) ON CONFLICT(key) DO UPDATE SET value=json_set(career_records.value,?,json(?))").bind(candidateReviewKey,id,value,path,value).run();
    return json({ok:true});
   }
   const skipMatch=u.pathname.match(/^\/api\/skipped-candidates\/([\w-]{1,100})$/);
   if(skipMatch){
    if(!skippedKey)return json({error:'ChatGPT 로그인 후 저장할 수 있습니다.'},401);
    if(typeof body?.skipped!=='boolean'||(body.skipped&&(typeof body.note!=='string'||body.note.length>5000)))return json({error:'지원 안 함 메모는 5,000자 이내로 입력하세요.'},400);
    const id=skipMatch[1];
    const path='$."'+id+'"';
    if(!body.skipped){
     await env.DB.prepare("UPDATE career_records SET value=json_remove(value,?) WHERE key=?").bind(path,skippedKey).run();
     return json({ok:true});
    }
    const rows=await env.DB.prepare("SELECT key,value FROM career_records WHERE key IN ('snapshot',?,'candidateApplications')").bind(skippedKey).all();
    const records=Object.fromEntries(rows.results.map(row=>[row.key,JSON.parse(row.value)]));
    const data=records.snapshot||seed;
    const candidate=[...data.candidates,...(data.candidateVerificationPending||[])].find(item=>item.id===id)||records[skippedKey]?.[id]?.candidate;
    if(!candidate||applicationsWithRecordedCandidates(data,records.candidateApplications||{}).some(application=>application.id==='candidate-'+id||samePosting(candidate,application)))return json({error:'등록된 지원 후보가 아닙니다.'},404);
    const value=JSON.stringify({candidate,note:body.note.trim(),updatedAt:new Date().toISOString()});
    await env.DB.prepare("INSERT INTO career_records(key,value) VALUES(?,json_object(?,json(?))) ON CONFLICT(key) DO UPDATE SET value=json_set(career_records.value,?,json(?))").bind(skippedKey,id,value,path,value).run();
    return json({ok:true});
   }
   if(u.pathname==='/api/closed-candidates'){
    if(!Array.isArray(body)||body.length>200)return json({error:'마감 기록 목록을 확인해 주세요.'},400);
    const archive={};
    for(const entry of body){
     const {id,company,role,platform,url,deadline='',closedOn,reason}=entry||{};
     if(typeof id!=='string'||!/^([a-z0-9]+[_-])+[a-z0-9_-]+$/i.test(id)||id.length>100
       ||![company,role,platform].every(value=>typeof value==='string'&&value.trim()&&value.length<=300)
       ||typeof url!=='string'||url.length>2000||!/^https?:\/\//i.test(url)
       ||typeof deadline!=='string'||deadline.length>300||typeof reason!=='string'||!reason.trim()||reason.length>500
       ||!/^\d{4}-\d{2}-\d{2}$/.test(closedOn)||!Number.isFinite(Date.parse(closedOn))
       ||koreaDate(new Date(closedOn))!==closedOn||closedOn>koreaDate(new Date(Date.now()+9*3600000))){
      return json({error:'공고 정보와 마감 근거를 확인해 주세요.'},400);
     }
     archive[id]={candidate:{id,company,role,platform,url,deadline},closedOn,reason};
    }
    await archiveStatement(env.DB,archive).run();
    return json({ok:true});
   }
   const candidateMatch=u.pathname.match(/^\/api\/candidate-applications\/([\w-]{1,100})$/);
   if(candidateMatch){
    if(body?.confirmed!==true)return json({error:'지원 완료 여부를 확인해 주세요.'},400);
    const candidateId=candidateMatch[1];
    const rows=await env.DB.prepare("SELECT key,value FROM career_records WHERE key IN ('snapshot','candidateApplications')").all();
    const records=Object.fromEntries(rows.results.map(row=>[row.key,JSON.parse(row.value)]));
    const recorded=records.candidateApplications||{};
    if(Object.hasOwn(recorded,candidateId))return json({ok:true});
    const data=records.snapshot||seed;
    const candidate=[...data.candidates,...(data.candidateVerificationPending||[])].find(a=>String(a.id)===candidateId);
    if(!candidate)return json({error:'등록된 지원 후보가 아닙니다.'},404);
    // This records an application the user already submitted; it never submits one.
    if(applicationsWithRecordedCandidates(data,recorded).some(a=>samePosting(a,candidate)))return json({ok:true});
    await saveApplication(env.DB,candidateId,applicationRecord(candidateId,candidate,'직접 지원 완료 체크'));
    return json({ok:true});
   }
   const profileMatch=u.pathname.match(/^\/api\/profile-progress\/([\w-]{1,100})\/(edited|completed)$/);
   if(profileMatch){
    if(typeof body?.checked!=='boolean')return json({error:'체크 상태를 확인해 주세요.'},400);
    const [,id,field]=profileMatch;
    const row=await env.DB.prepare("SELECT value FROM career_records WHERE key='snapshot'").first();
    const data=row?JSON.parse(row.value):seed;
    if(!data.profiles?.some(profile=>profile.id===id))return json({error:'등록된 플랫폼이 아닙니다.'},404);
    const path='$."'+id+'"';
    const value=JSON.stringify({[field]:body.checked});
    await env.DB.prepare("INSERT INTO career_records(key,value) VALUES('profileProgress',json_object(?,json(?))) ON CONFLICT(key) DO UPDATE SET value=json_set(career_records.value,?,json_patch(COALESCE(json_extract(career_records.value,?),'{}'),?))").bind(id,value,path,path,value).run();
    return json({ok:true});
   }
   const statusMatch=u.pathname.match(/^\/api\/application-status\/(\d+|candidate-[\w-]{1,100})$/);
   if(statusMatch){
    const allowed=['접수','서류 검토 중','서류 통과','1차 면접','2차 면접','최종 면접','최종합격','서류 탈락','면접 탈락','지원 철회'];
    if(!allowed.includes(body.status)||typeof body.note!=='string'||body.note.length>5000)return json({error:'지원 상태와 메모를 확인해 주세요.'},400);
    const row=await env.DB.prepare("SELECT value FROM career_records WHERE key='snapshot'").first();const data=row?JSON.parse(row.value):seed;
    const recorded=await env.DB.prepare("SELECT value FROM career_records WHERE key='candidateApplications'").first();
    const app=applicationsWithRecordedCandidates(data,recorded?JSON.parse(recorded.value):{}).find(a=>String(a.id)===statusMatch[1]);if(!app)return json({error:'등록된 지원이 아닙니다.'},404);
    const existing=await env.DB.prepare("SELECT value FROM career_records WHERE key='applicationStatuses'").first();
    const prev=existing?JSON.parse(existing.value)[statusMatch[1]]:null;
    const entry={status:body.status,note:body.note,updatedAt:new Date().toISOString()};
    const value={...entry,history:[...(prev?.history||[]),{...entry,previousStatus:prev?.status||app.status}].slice(-50)};
    await env.DB.prepare("INSERT INTO career_records(key,value) VALUES('applicationStatuses',json_object(?,json(?))) ON CONFLICT(key) DO UPDATE SET value=json_set(career_records.value,?,json(?))").bind(statusMatch[1],JSON.stringify(value),'$."'+statusMatch[1]+'"',JSON.stringify(value)).run();
    return json({ok:true,value});
   }
   const todoMatch=u.pathname.match(/^\/api\/todos\/([\w-]{1,100})$/);
   if(todoMatch){
    if(typeof body.title!=='string'||!body.title.trim()||body.title.length>200||typeof body.note!=='string'||body.note.length>10000||typeof body.done!=='boolean'||typeof body.due!=='string'||(body.due&&!/^\d{4}-\d{2}-\d{2}$/.test(body.due)))return json({error:'할 일 제목·날짜·메모를 확인해 주세요.'},400);
    const todo={title:body.title.trim(),due:body.due,note:body.note,done:body.done,updatedAt:new Date().toISOString()};
    await env.DB.prepare("INSERT INTO career_records(key,value) VALUES('todos',json_set(json(?),?,json(?))) ON CONFLICT(key) DO UPDATE SET value=json_set(career_records.value,?,json(?))").bind(JSON.stringify(seedTodos),'$."'+todoMatch[1]+'"',JSON.stringify(todo),'$."'+todoMatch[1]+'"',JSON.stringify(todo)).run();
    return json({ok:true,todo});
   }
   if(u.pathname==='/api/snapshot'){
    if(!Array.isArray(body.applications)||!Array.isArray(body.issues)||!Array.isArray(body.candidates)
      ||(body.candidateVerificationPending!==undefined&&!Array.isArray(body.candidateVerificationPending)))return json({error:'데이터 형식 오류'},400);
    const rows=await env.DB.prepare("SELECT key,value FROM career_records WHERE key IN ('snapshot','closedCandidates','candidateApplications')").all();
    const records=Object.fromEntries(rows.results.map(row=>[row.key,JSON.parse(row.value)]));
    const before=records.snapshot||seed;
    const now=Date.now();
    const archive={...expiredCandidates(before.candidates,now),...expiredCandidates(body.candidates,now)};
    const finished=[
     ...body.candidates,
     ...applicationsWithRecordedCandidates(body,records.candidateApplications||{}),
     ...Object.values({...archive,...records.closedCandidates}).map(record=>record.candidate),
     ...(Array.isArray(body.closedCandidates)?body.closedCandidates:[])
    ];
    const pending=new Map();
    for(const candidate of [...(body.candidateVerificationPending||[]),...(before.candidateVerificationPending||[]),...before.candidates]){
     if(finished.some(item=>item.id===candidate.id||item.id==='candidate-'+candidate.id||samePosting(item,candidate)))continue;
     if(pending.has(candidate.id))continue;
     pending.set(candidate.id,candidate.recheckNote?candidate:{
      ...candidate,recheckNote:'최신 갱신에서 접수 상태를 재확인하지 못했습니다.'
     });
    }
    if(pending.size||body.candidateVerificationPending)body.candidateVerificationPending=[...pending.values()];
    const snapshot=env.DB.prepare("INSERT INTO career_records(key,value) VALUES('snapshot',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(body));
    if(Object.keys(archive).length)await env.DB.batch([archiveStatement(env.DB,archive,true),snapshot]);
    else await snapshot.run();
    return json({ok:true});
   }
   {
    const m=u.pathname.match(/^\/api\/(reviews|links|requests)\/([\w-]+)$/);if(!m)return json({error:'없는 경로'},404);
    const key=m[1];
    let value;
    if(key==='requests'){
     const snapshot=await env.DB.prepare("SELECT value FROM career_records WHERE key='snapshot'").first();
     const data=snapshot?JSON.parse(snapshot.value):seed;
     if(!data.issues.some(x=>x.id===m[2]))return json({error:'등록된 점검 항목만 요청할 수 있습니다'},400);
     if(typeof body.note!=='string'||body.note.length>10000)return json({error:'요청 내용을 10000자 이내로 입력하세요'},400);
     const existing=await env.DB.prepare("SELECT value FROM career_records WHERE key='requests'").first();
     const previous=existing?JSON.parse(existing.value)[m[2]]:null;
     if(!body.agentUpdate&&previous&&['pending','processing'].includes(previous.status))return json({error:'이미 접수된 요청입니다. 처리 상태를 확인해 주세요.'},409);
     if(body.agentUpdate){
      if(!['pending','processing','completed','needs_input','failed'].includes(body.status))return json({error:'상태 오류'},400);
      value={...previous,note:body.note,status:body.status,result:String(body.result||'').slice(0,20000),files:Array.isArray(body.files)?body.files.slice(0,10):[],updatedAt:new Date().toISOString()};
     }else value={note:body.note,status:'pending',requestedAt:new Date().toISOString(),updatedAt:new Date().toISOString(),result:'',files:[]};
    }else if(key==='reviews'){
     if(typeof body.done!=='boolean'||typeof body.note!=='string'||body.note.length>10000)return json({error:'메모 형식 오류'},400);
     value={done:body.done,note:body.note,updatedAt:new Date().toISOString()};
    }else{
     if(!Array.isArray(body)||body.length>20||body.some(l=>typeof l.label!=='string'||l.label.length>100||typeof l.url!=='string'||l.url.length>2000||!/^https?:\/\//i.test(l.url)))return json({error:'http 또는 https 링크를 입력하세요'},400);
     value=body;
    }
    // json_set updates only this item, preserving simultaneous edits to other cards.
    await env.DB.prepare("INSERT INTO career_records(key,value) VALUES(?,json_object(?,json(?))) ON CONFLICT(key) DO UPDATE SET value=json_set(career_records.value,?,json(?))").bind(key,m[2],JSON.stringify(value),'$."'+m[2]+'"',JSON.stringify(value)).run();
    return json({ok:true});
   }
  }catch(e){return json({error:'저장 또는 조회 실패. 다시 시도해 주세요.'},500);}
 }};
}

