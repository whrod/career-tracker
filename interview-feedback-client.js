(() => {
 const panel = document.querySelector('#interview-feedback');
 const tab = document.querySelector('#interview-feedback-tab');
 const find = selector => panel.querySelector(selector);
 const gate = find('#feedback-gate');
 const gateStatus = find('#feedback-gate-status');
 const signIn = find('#feedback-sign-in');
 const retry = find('#feedback-retry');
 const unlockForm = find('#feedback-unlock-form');
 const password = find('#feedback-password');
 const lockButton = find('#feedback-lock-button');
 const workspace = find('#feedback-workspace');
 const actionStatus = find('#feedback-action-status');
 const recordings = find('#feedback-recordings');
 const driveStatus = find('#feedback-drive-status');
 const driveFolder = find('#feedback-drive-folder');
 const driveSignIn = find('#feedback-drive-sign-in');
 const refreshRecordings = find('#feedback-refresh');
 const driveRequestForm = find('#feedback-drive-request-form');
 const driveRequestInput = find('#feedback-drive-recording-url');
 const driveRequestSubmit = driveRequestForm.querySelector('button');
 const driveSubmitStatus = find('#feedback-drive-submit-status');
 const driveRequestList = find('#feedback-drive-requests');
 const driveRequestsStatus = find('#feedback-drive-requests-status');
 const refreshDriveRequests = find('#feedback-refresh-drive-requests');
 const reportsList = find('#feedback-reports');
 const reportsStatus = find('#feedback-reports-status');
 const refreshReports = find('#feedback-refresh-reports');
 const uploadForm = find('#feedback-upload-form');
 const audioInput = find('#feedback-audio');
 const audioPlayer = find('#feedback-upload-player');
 const uploadHint = find('#feedback-upload-hint');
 const transcriptForm = find('#feedback-transcript-form');
 const titleInput = find('#feedback-report-title');
 const analysisStatus = find('#feedback-analysis-status');
 const codexCopy = find('#feedback-codex-copy');
 const copyText = find('#feedback-copy-text');

 let accessVersion = 0;
 let reportsVersion = 0;
 let driveRequestsVersion = 0;
 let accessRequest;
 let dataRequest;
 let expiryTimer;
 let sessionExpiresAt = 0;
 let unlocked = false;
 let locking = false;
 let analysisRunning = false;
 let driveRequestSaving = false;
 let audioPreviewUrl;
 let drive = {};
 let reports = [];
 let driveRequests = [];
 const defaultAudioLimit = 24 * 1024 * 1024;

 async function request(endpoint, {body, signal} = {}) {
  const upload = body instanceof FormData;
  const response = await fetch('/api/interview-feedback/' + endpoint, {
   method: body === undefined ? 'GET' : 'POST',
   headers: body === undefined || upload ? undefined : {'Content-Type': 'application/json'},
   body: body === undefined || upload ? body : JSON.stringify(body),
   cache: 'no-store',
   signal
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
   const error = new Error(result?.error || '서버 응답을 확인하지 못했습니다. 다시 시도해 주세요.');
   error.status = response.status;
   throw error;
  }
  return result;
 }

 function trustedLink(link, allowed) {
  try {
   const url = new URL(link, location.origin);
   return allowed(url) ? url.href : '';
  } catch {
   return '';
  }
 }

 const driveLink = link => trustedLink(link, url => url.protocol === 'https:' && url.hostname === 'drive.google.com');
 const signInLink = link => trustedLink(link, url => url.origin === location.origin && url.pathname === '/signin-with-chatgpt');

 function displayLink(element, url) {
  element.hidden = !url;
  if (url) element.href = url;
  else element.removeAttribute('href');
 }

 function status(element, message, error = false) {
  element.textContent = message;
  element.hidden = !message;
  element.classList.toggle('error', error);
 }

 function dropPreview() {
  audioPlayer.pause();
  if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
  audioPreviewUrl = undefined;
  audioPlayer.hidden = true;
  audioPlayer.removeAttribute('src');
 }

 function clearWorkspace() {
  dataRequest?.abort();
  clearTimeout(expiryTimer);
  sessionExpiresAt = 0;
  unlocked = false;
  analysisRunning = false;
  driveRequestSaving = false;
  workspace.hidden = true;
  lockButton.hidden = true;
  drive = {};
  reports = [];
  driveRequests = [];
  driveRequestForm.reset();
  uploadForm.reset();
  transcriptForm.reset();
  titleInput.value = '';
  copyText.value = '';
  copyText.hidden = true;
  transcriptForm.querySelector('details').open = false;
  dropPreview();
  recordings.replaceChildren();
  driveRequestList.replaceChildren();
  reportsList.replaceChildren();
  displayLink(driveFolder, '');
  displayLink(driveSignIn, '');
  [actionStatus, driveStatus, driveSubmitStatus, driveRequestsStatus, reportsStatus, analysisStatus].forEach(element => status(element, ''));
 }

 function showGate(message, {login = '', unlock = false, retryAction, error = false} = {}) {
  gate.hidden = false;
  status(gateStatus, message, error);
  displayLink(signIn, signInLink(login));
  unlockForm.hidden = !unlock;
  retry.hidden = !retryAction;
  retry.onclick = retryAction || null;
 }

 function beginAccessAttempt() {
  accessRequest?.abort();
  accessRequest = new AbortController();
  return {version: ++accessVersion, signal: accessRequest.signal};
 }

 function openWorkspace({expiresInMs}) {
  dataRequest = new AbortController();
  unlocked = true;
  if (Number.isFinite(expiresInMs) && expiresInMs >= 0) {
   sessionExpiresAt = Date.now() + expiresInMs;
   expiryTimer = setTimeout(sessionExpired, expiresInMs);
  }
  gate.hidden = true;
  workspace.hidden = false;
  lockButton.hidden = false;
  refreshRecordings.disabled = false;
  refreshDriveRequests.disabled = false;
  driveRequestSubmit.disabled = false;
  refreshReports.disabled = false;
  updateAnalysisControls();
  loadRecordings();
  loadDriveRequests();
  loadReports();
 }

 async function checkSession() {
  if (unlocked || locking) return;
  const {version, signal} = beginAccessAttempt();
  showGate('접근 권한을 확인하는 중입니다.');
  try {
   const result = await request('session', {signal});
   if (version !== accessVersion) return;
   if (result.signInUrl) {
    showGate('이관사 소유자 계정으로 로그인해 주세요.', {login: result.signInUrl});
   } else if (result.authenticated === false) {
    showGate('이 계정에는 면접 피드백 열람 권한이 없습니다.');
   } else if (!result.configured) {
    showGate('면접 피드백 잠금 설정을 사용할 수 없습니다.', {retryAction: checkSession, error: true});
   } else if (result.unlocked) {
    openWorkspace(result);
   } else {
    showGate('비밀번호를 입력하면 녹음과 피드백을 열 수 있습니다.', {unlock: true});
   }
  } catch (error) {
   if (version === accessVersion) showGate(error.message, {retryAction: checkSession, error: true});
  }
 }

 unlockForm.addEventListener('submit', async event => {
  event.preventDefault();
  const {version, signal} = beginAccessAttempt();
  const button = unlockForm.querySelector('button');
  button.disabled = true;
  status(gateStatus, '비밀번호를 확인하는 중입니다.');
  try {
   const result = await request('unlock', {body: {password: password.value}, signal});
   if (version !== accessVersion) return;
   if (!result.unlocked) throw new Error('잠금을 해제하지 못했습니다. 다시 시도해 주세요.');
   openWorkspace(result);
   lockButton.focus();
  } catch (error) {
   if (version === accessVersion) {
    status(gateStatus, error.message, true);
    password.focus();
   }
  } finally {
   password.value = '';
   button.disabled = false;
  }
 });

 async function lock() {
  if (locking) return;
  locking = true;
  const {version, signal} = beginAccessAttempt();
  clearWorkspace();
  showGate('면접 피드백을 잠그는 중입니다.');
  try {
   await request('lock', {body: {}, signal});
   if (version !== accessVersion) return;
   showGate('면접 피드백을 잠갔습니다.', {unlock: true});
   password.focus();
  } catch (error) {
   if (version === accessVersion) showGate(error.message, {retryAction: lock, error: true});
  } finally {
   locking = false;
  }
 }

 lockButton.addEventListener('click', lock);

 const dateText = value => {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime())
   ? date.toLocaleString('ko-KR', {timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short'})
   : '';
 };

 const fileSize = bytes => {
  const size = Number(bytes);
  if (!Number.isFinite(size) || size <= 0) return '';
  if (size < 1024 * 1024) return Math.ceil(size / 1024) + ' KB';
  return (size / (1024 * 1024)).toLocaleString('ko-KR', {maximumFractionDigits: 1}) + ' MB';
 };

 const driveRequestLabels = {pending: '대기 중', processing: '분석 중', completed: '완료', failed: '실패'};

 function driveRequestBadge(state) {
  const label = driveRequestLabels[state] || '상태 확인 필요';
  return `<span class="badge${state === 'failed' ? ' feedback-request-failed' : ''}">${label}</span>`;
 }

 function driveRecordingUrl(value) {
  const candidate = driveLink(value);
  if (!candidate) return '';
  const url = new URL(candidate);
  if (url.username || url.password || url.port) return '';
  const pathId = url.pathname.match(/^\/file\/d\/([\w-]+)(?:\/(?:view|preview))?\/?$/)?.[1];
  const queryId = /^\/(?:open|uc)\/?$/.test(url.pathname) ? url.searchParams.get('id') : '';
  return /^[\w-]+$/.test(pathId || queryId || '') ? url.href : '';
 }

 function renderDriveRequests() {
  driveRequestList.innerHTML = driveRequests.map(item => {
   const url = driveRecordingUrl(item.url);
   const updated = dateText(item.updatedAt || item.requestedAt);
   const failure = item.status === 'failed' ? item.error || '녹음을 분석하지 못했습니다.' : '';
   return `<li><div>
    <div class="feedback-request-title"><strong>${esc(item.title || 'Drive 녹음')}</strong>${driveRequestBadge(item.status)}</div>
    ${updated ? `<div class="muted">${esc(updated)}</div>` : ''}
    ${failure ? `<div class="muted">${esc(failure)}</div>` : ''}
    </div><div class="feedback-actions">
    ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Drive 파일 열기</a>` : ''}
    ${item.status === 'completed' && item.reportId ? `<button type="button" class="btn" data-drive-report="${esc(item.reportId)}">피드백 보기</button>` : ''}
    ${item.status === 'failed' && item.retryable && url ? `<button type="button" class="btn" data-drive-retry="${esc(item.recordingId)}" ${driveRequestSaving ? 'disabled' : ''}>다시 요청</button>` : ''}
    </div></li>`;
  }).join('');
 }

 async function loadDriveRequests() {
  const version = accessVersion;
  const generation = ++driveRequestsVersion;
  refreshDriveRequests.disabled = true;
  status(driveRequestsStatus, '분석 요청 내역을 불러오는 중입니다.');
  try {
   const {requests} = await request('drive-requests', {signal: dataRequest.signal});
   if (version !== accessVersion || generation !== driveRequestsVersion) return;
   const sawCompletion = driveRequests.length && requests.some(item => item.reportId && !reports.some(report => report.id === item.reportId));
   driveRequests = requests;
   renderDriveRequests();
   renderRecordings();
   status(driveRequestsStatus, requests.length ? '' : '접수한 Drive 분석 요청이 없습니다.');
   if (sawCompletion) loadReports();
  } catch (error) {
   if (version !== accessVersion || generation !== driveRequestsVersion) return;
   if (error.status === 401) return sessionExpired();
   status(driveRequestsStatus, error.message, true);
  } finally {
   if (version === accessVersion && generation === driveRequestsVersion) refreshDriveRequests.disabled = false;
  }
 }

 function setDriveRequestSaving(saving) {
  driveRequestSaving = saving;
  driveRequestSubmit.disabled = saving;
  panel.querySelectorAll('[data-drive-retry], [data-queue-recording]').forEach(button => {button.disabled = saving;});
 }

 async function saveDriveRequest(payload, message) {
  if (!unlocked || driveRequestSaving) return false;
  const version = accessVersion;
  setDriveRequestSaving(true);
  status(message, 'Drive 분석 요청을 접수하는 중입니다.');
  try {
   const {request: item} = await request('drive-requests', {body: payload, signal: dataRequest.signal});
   if (version !== accessVersion) return false;
   const refreshPending = refreshDriveRequests.disabled;
   ++driveRequestsVersion;
   driveRequests = [item, ...driveRequests.filter(existing => existing.recordingId !== item.recordingId)];
   renderDriveRequests();
   renderRecordings();
   if (message !== driveRequestsStatus) status(driveRequestsStatus, '');
   const confirmation = {
    pending: 'Drive 녹음 분석 요청을 접수했습니다. 요청 내역에서 진행 상태를 확인할 수 있습니다.',
    processing: '이 녹음을 분석 중입니다.',
    completed: '이 녹음의 피드백이 준비되었습니다.',
    failed: '기존 요청이 실패했습니다. 요청 내역에서 사유를 확인해 주세요.'
   };
   status(message, confirmation[item.status] || '요청 내역을 새로고침해 상태를 확인해 주세요.', item.status === 'failed');
   if (item.reportId && !reports.some(report => report.id === item.reportId)) loadReports();
   if (refreshPending) loadDriveRequests();
   return true;
  } catch (error) {
   if (version !== accessVersion) return false;
   if (error.status === 401) sessionExpired();
   else status(message, error.message, true);
   return false;
  } finally {
   if (version === accessVersion) setDriveRequestSaving(false);
  }
 }

 driveRequestForm.addEventListener('submit', async event => {
  event.preventDefault();
  const input = driveRequestInput.value.trim();
  const url = driveRecordingUrl(input);
  if (!url) {
   status(driveSubmitStatus, 'Google Drive에서 녹음 파일의 링크를 복사해 입력해 주세요.', true);
   driveRequestInput.focus();
   return;
  }
  if (await saveDriveRequest({url, title: titleInput.value.trim()}, driveSubmitStatus) && driveRequestInput.value.trim() === input) driveRequestInput.value = '';
 });

 refreshDriveRequests.addEventListener('click', loadDriveRequests);
 driveRequestList.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.driveRetry) {
   const item = driveRequests.find(entry => entry.recordingId === button.dataset.driveRetry);
   if (item?.retryable) await saveDriveRequest({url: item.url, retry: true}, driveRequestsStatus);
  }
  const reportId = button.dataset.driveReport;
  if (reportId) {
   const version = accessVersion;
   if (!reports.some(report => report.id === reportId)) await loadReports();
   if (version !== accessVersion) return;
   if (reports.some(report => report.id === reportId)) showReport(reportId);
   else status(driveRequestsStatus, '피드백을 불러오지 못했습니다. 다시 시도해 주세요.', true);
  }
 });

 function renderRecordings() {
  recordings.innerHTML = (drive.recordings || []).map(recording => {
   const url = driveLink(recording.webViewLink);
   const saved = reports.find(report => report.recordingId === recording.id);
   const queued = driveRequests.find(item => item.recordingId === recording.id);
   const metadata = [dateText(recording.createdAt || recording.modifiedAt), fileSize(recording.size)].filter(Boolean).join(' · ');
   return `<li><div class="recording-name"><strong>${esc(recording.name)}</strong>${metadata ? `<div class="muted">${esc(metadata)}</div>` : ''}</div>
    <div class="feedback-actions">
     ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Drive에서 듣기</a>` : ''}
     ${saved ? `<button type="button" class="btn" data-open-report="${esc(saved.id)}">피드백 보기</button>` : ''}
     ${!saved && queued ? driveRequestBadge(queued.status) : ''}
     ${drive.canAnalyzeAudio && !saved && !queued ? `<button type="button" class="btn btn-primary" data-analyze-recording="${esc(recording.id)}" ${analysisRunning ? 'disabled' : ''}>녹음 분석</button>` : ''}
     ${drive.canRequestDrive && !saved && !queued && !drive.canAnalyzeAudio ? `<button type="button" class="btn btn-primary" data-queue-recording="${esc(recording.id)}" ${driveRequestSaving ? 'disabled' : ''}>분석 요청</button>` : ''}
     ${!drive.canAnalyzeAudio && !drive.canRequestDrive && !saved ? `<button type="button" class="btn" data-copy-recording="${esc(recording.id)}">Codex 요청 복사</button>` : ''}
    </div></li>`;
  }).join('');
 }

 async function loadRecordings() {
  const version = accessVersion;
  refreshRecordings.disabled = true;
  status(driveStatus, '녹음 목록을 불러오는 중입니다.');
  try {
   const result = await request('recordings', {signal: dataRequest.signal});
   if (version !== accessVersion) return;
   drive = result;
   displayLink(driveFolder, driveLink(result.folderUrl));
   displayLink(driveSignIn, signInLink(result.signInUrl));
   renderRecordings();
   const cachedAt = result.recordingsSource === 'cache' ? dateText(result.cachedAt) : '';
   const count = result.recordings.length;
   const overview = result.driveAvailable
    ? `${count}개 녹음${cachedAt ? ' · 마지막 동기화 ' + cachedAt : ''}${!count && !cachedAt ? ' · Drive 폴더에 녹음을 추가해 주세요.' : ''}`
    : 'Drive 폴더를 열어 녹음을 확인해 주세요.';
   status(driveStatus, result.driveAvailable ? overview : result.driveError || overview, Boolean(result.driveError && !result.driveAvailable));
  } catch (error) {
   if (version !== accessVersion) return;
   if (error.status === 401) return sessionExpired();
   status(driveStatus, error.message, true);
  } finally {
   if (version === accessVersion) {
    refreshRecordings.disabled = false;
    updateAnalysisControls();
   }
  }
 }

 function sessionExpired() {
  ++accessVersion;
  clearWorkspace();
  checkSession();
 }

 const lines = text => `<p class="feedback-text">${esc(text)}</p>`;
 const list = values => Array.isArray(values) && values.length ? `<ol>${values.map(value => `<li>${lines(value)}</li>`).join('')}</ol>` : '';

 function renderFeedback(feedback) {
  if (typeof feedback === 'string') return lines(feedback);
  if (!feedback) return '';
  const sections = (feedback.sections || []).map(section => {
   const examples = (section.examples || []).map(example => `<li>
    ${example.timestamp ? `<span class="badge">${esc(example.timestamp)}</span>` : ''}
    ${example.quote ? `<blockquote class="feedback-text">${esc(example.quote)}</blockquote>` : ''}
    ${example.problem ? lines(example.problem) : ''}
    ${example.improvement ? `<p class="muted">개선 예시</p>${lines(example.improvement)}` : ''}
   </li>`).join('');
   return `<section><h4>${esc(section.category)}</h4>${lines(section.assessment)}${examples ? `<ol class="feedback-examples">${examples}</ol>` : ''}</section>`;
  }).join('');
  return `${feedback.summary ? `<h4>총평</h4>${lines(feedback.summary)}` : ''}
   ${feedback.priority?.length ? `<h4>먼저 고칠 점</h4>${list(feedback.priority)}` : ''}
   ${sections}
   ${feedback.rehearsal?.length ? `<h4>다음 면접 연습</h4>${list(feedback.rehearsal)}` : ''}
   ${feedback.limitations ? `<p class="muted feedback-text">${esc(feedback.limitations)}</p>` : ''}`;
 }

 function transcriptTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return [hours || null, String(minutes).padStart(2, '0'), String(total % 60).padStart(2, '0')]
   .filter(part => part !== null).join(':');
 }

 function transcriptLabel(segment) {
  const start = transcriptTime(segment.start);
  const end = transcriptTime(segment.end);
  return end && start && end !== start ? `${start}–${end}` : start || end;
 }

 function transcriptDetails(report) {
  return `<details class="feedback-transcript" ${report.hasTranscript ? 'data-saved-transcript' : ''}>
   <summary>전체 음성 텍스트</summary>
   ${report.hasTranscript ? `<div class="feedback-actions">
    <button type="button" class="btn" data-copy-transcript hidden>전체 텍스트 복사</button>
    <button type="button" class="btn" data-retry-transcript hidden>다시 불러오기</button>
    <p class="muted" data-transcript-status role="status" aria-live="polite" hidden></p>
   </div>
   <p class="muted feedback-text" data-transcript-note hidden></p>
   <ol class="feedback-transcript-body" aria-label="면접 전사문"></ol>`
   : '<p class="muted">저장된 전체 음성 텍스트가 없습니다.</p>'}
   </details>`;
 }

 function bindTranscript(detail) {
  const reportId = detail.closest('[data-feedback-report]').dataset.feedbackReport;
  const body = detail.querySelector('.feedback-transcript-body');
  const note = detail.querySelector('[data-transcript-note]');
  const message = detail.querySelector('[data-transcript-status]');
  const copy = detail.querySelector('[data-copy-transcript]');
  const retry = detail.querySelector('[data-retry-transcript]');
  let loading = false;
  let finished = false;

  async function load() {
   if (!detail.open || !unlocked || loading || finished) return;
   const version = accessVersion;
   loading = true;
   retry.hidden = true;
   status(message, '전체 음성 텍스트를 불러오는 중입니다.');
   try {
    const {transcript} = await request('reports/' + encodeURIComponent(reportId) + '/transcript', {signal: dataRequest.signal});
    if (version !== accessVersion || !detail.isConnected) return;
    const segments = Array.isArray(transcript?.segments) ? transcript.segments : [];
    if (!segments.length) {
     status(message, '저장된 전체 음성 텍스트가 없습니다.');
     finished = true;
     return;
    }
    body.innerHTML = segments.map(segment => {
     const time = transcriptLabel(segment);
     return `<li><div class="feedback-transcript-meta">
      ${time ? `<span class="badge feedback-transcript-time">${esc(time)}</span>` : ''}
      ${segment.speaker ? `<strong>${esc(segment.speaker)}</strong>` : ''}
      </div>${lines(segment.text)}</li>`;
    }).join('');
    status(note, transcript.note || '');
    status(message, '');
    copy.hidden = false;
    copy.onclick = async () => {
     if (version !== accessVersion || !detail.isConnected) return;
     const text = segments.map(segment => [transcriptLabel(segment), segment.speaker, segment.text].filter(Boolean).join(' ')).join('\n');
     try {
      await navigator.clipboard.writeText(text);
      if (version === accessVersion && detail.isConnected) status(message, '전체 음성 텍스트를 복사했습니다.');
     } catch {
      if (version !== accessVersion || !detail.isConnected || !detail.open) return;
      const selection = window.getSelection();
      if (selection) {
       const range = document.createRange();
       range.selectNodeContents(body);
       selection.removeAllRanges();
       selection.addRange(range);
      }
      status(message, '선택된 음성 텍스트를 복사해 주세요.');
     }
    };
    finished = true;
   } catch (error) {
    if (version !== accessVersion) return;
    if (error.status === 401) return sessionExpired();
    if (!detail.isConnected) return;
    status(message, error.message, true);
    retry.hidden = false;
   } finally {
    loading = false;
   }
  }

  detail.addEventListener('toggle', load);
  retry.addEventListener('click', load);
 }

 function renderReports(preferredId) {
  const openIds = new Set([...reportsList.querySelectorAll('[data-feedback-report][open]')].map(element => element.dataset.feedbackReport));
  if (preferredId) openIds.add(preferredId);
  const sourceLabel = {audio: '녹음', drive: 'Drive 녹음', upload: '녹음', transcript: '전사문', manual: '직접 저장', prepared: '별도 검토'};
  reportsList.innerHTML = reports.map((report, index) => {
   const meta = [sourceLabel[report.source], dateText(report.createdAt)].filter(Boolean).join(' · ');
   const open = openIds.size ? openIds.has(report.id) : index === 0;
   return `<details class="card feedback-report" data-feedback-report="${esc(report.id)}" ${open ? 'open' : ''}>
    <summary>${esc(report.title || '면접 피드백')}${meta ? ` <span class="muted">· ${esc(meta)}</span>` : ''}</summary>
    <div class="feedback-report-body">${transcriptDetails(report)}${renderFeedback(report.feedback)}</div></details>`;
  }).join('');
  reportsList.querySelectorAll('[data-saved-transcript]').forEach(bindTranscript);
  status(reportsStatus, reports.length ? '' : '저장된 면접 피드백이 없습니다.');
 }

 function showReport(id) {
  const detail = [...reportsList.children].find(element => element.dataset.feedbackReport === id);
  if (!detail) return;
  detail.open = true;
  if (panel.classList.contains('active')) detail.querySelector('summary').focus();
 }

 async function loadReports() {
  const version = accessVersion;
  const generation = ++reportsVersion;
  refreshReports.disabled = true;
  status(reportsStatus, '저장된 피드백을 불러오는 중입니다.');
  try {
   const result = await request('reports', {signal: dataRequest.signal});
   if (version !== accessVersion || generation !== reportsVersion) return;
   reports = result.reports;
   renderReports();
   renderRecordings();
  } catch (error) {
   if (version !== accessVersion || generation !== reportsVersion) return;
   if (error.status === 401) return sessionExpired();
   status(reportsStatus, error.message, true);
  } finally {
   if (version === accessVersion) refreshReports.disabled = false;
  }
 }

 refreshRecordings.addEventListener('click', loadRecordings);
 refreshReports.addEventListener('click', loadReports);

 function updateAnalysisControls() {
  const audioLimit = fileSize(drive.audioMaxBytes || defaultAudioLimit);
  uploadHint.textContent = drive.canUploadAudio
   ? `Drive에서 내려받은 녹음 파일을 선택하세요. 최대 ${audioLimit}입니다.`
   : 'Drive에서 내려받은 녹음 파일을 선택하면 이 기기에서 미리 들을 수 있습니다.';
  uploadForm.querySelector('button').hidden = !drive.canUploadAudio;
  uploadForm.querySelector('button').disabled = analysisRunning || !drive.canUploadAudio;
  transcriptForm.hidden = !drive.analysisAvailable;
  transcriptForm.querySelector('button').disabled = analysisRunning || !drive.analysisAvailable;
  recordings.querySelectorAll('[data-analyze-recording]').forEach(button => {button.disabled = analysisRunning;});
  codexCopy.hidden = !!drive.canAnalyzeAudio;
  status(analysisStatus, drive.analysisAvailable || drive.canUploadAudio ? ''
   : '첨부 파일 분석을 사용할 수 없습니다.');
 }

 async function analyze(body) {
  if (analysisRunning) return false;
  const version = accessVersion;
  analysisRunning = true;
  updateAnalysisControls();
  status(actionStatus, '면접을 분석하는 중입니다. 피드백이 준비되면 자동으로 저장합니다.');
  try {
   const result = await request('analyze', {body, signal: dataRequest.signal});
   if (version !== accessVersion) return false;
   ++reportsVersion;
   reports = [result.report, ...reports.filter(report => report.id !== result.report.id)];
   renderReports(result.report.id);
   renderRecordings();
   status(actionStatus, '면접 피드백을 저장했습니다.');
   showReport(result.report.id);
   return true;
  } catch (error) {
   if (version !== accessVersion) return false;
   if (error.status === 401) sessionExpired();
   else status(actionStatus, error.message, true);
   return false;
  } finally {
   if (version === accessVersion) {
    analysisRunning = false;
    updateAnalysisControls();
   }
  }
 }

 recordings.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (button?.dataset.openReport) showReport(button.dataset.openReport);
  if (button?.dataset.analyzeRecording) analyze({recordingId: button.dataset.analyzeRecording, title: titleInput.value.trim()});
  if (button?.dataset.queueRecording) {
   const recording = drive.recordings.find(item => item.id === button.dataset.queueRecording);
   if (recording) {
    const url = driveRecordingUrl(recording.webViewLink) || 'https://drive.google.com/file/d/' + encodeURIComponent(recording.id) + '/view';
    saveDriveRequest({url, title: titleInput.value.trim() || recording.name.slice(0, 160)}, driveStatus);
   }
  }
  if (button?.dataset.copyRecording) {
   const recording = drive.recordings.find(item => item.id === button.dataset.copyRecording);
   if (recording) copyCodexRequest(recording);
  }
 });

 async function copyCodexRequest(recording) {
  const version = accessVersion;
  const folder = driveLink(drive.folderUrl);
  const selected = recording?.name || audioInput.files[0]?.name;
  const title = titleInput.value.trim();
  const locationHint = folder ? `Drive 폴더 ${folder}` : '이관사에 연결된 Drive 면접 녹음 폴더';
  const fileHint = selected ? `의 ‘${selected}’ 녹음` : '의 가장 최근 면접 녹음';
  const prompt = [`${locationHint}${fileHint}을 듣고 한국어로 솔직하게 피드백해줘.`,
   title ? `면접 제목은 ‘${title}’이야.` : '',
   '지원자의 말투와 전달력, 질문에 반응하는 태도, 답변 내용과 구체성을 각각 평가해줘. 녹음에서 확인한 시각과 발언을 근거로 먼저 고칠 점, 더 나은 답변 예시, 다음 면접 연습을 제안해줘. 확인하기 어려운 부분은 표시해줘.',
   '완성한 피드백은 이관사 면접 피드백 탭에 저장해줘.'].filter(Boolean).join('\n');
  try {
   await navigator.clipboard.writeText(prompt);
   if (version === accessVersion) {
    copyText.hidden = true;
    copyText.value = '';
    status(actionStatus, '요청을 복사했습니다. Codex 채팅에 붙여넣으세요.');
   }
  } catch {
   if (version !== accessVersion) return;
   codexCopy.hidden = false;
   copyText.value = prompt;
   copyText.hidden = false;
   copyText.select();
   status(actionStatus, '선택된 요청 문구를 복사해 Codex 채팅에 붙여넣으세요.');
  }
 }

 find('#feedback-copy-button').addEventListener('click', () => copyCodexRequest());

 audioInput.addEventListener('change', () => {
  dropPreview();
  const file = audioInput.files[0];
  if (!file) return;
  audioPreviewUrl = URL.createObjectURL(file);
  audioPlayer.src = audioPreviewUrl;
  audioPlayer.hidden = false;
 });

 uploadForm.addEventListener('submit', event => {
  event.preventDefault();
  const file = audioInput.files[0];
  if (!file || !drive.canUploadAudio) return;
  const limit = drive.audioMaxBytes || defaultAudioLimit;
  if (file.size > limit) {
   status(actionStatus, `파일은 ${fileSize(limit)} 이하로 올려 주세요.`, true);
   return;
  }
  const body = new FormData();
  body.append('audio', file);
  body.append('title', titleInput.value.trim() || file.name.slice(0, 160));
  analyze(body);
 });

 transcriptForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!drive.analysisAvailable) return;
  const title = titleInput.value.trim();
  const transcript = find('#feedback-transcript').value.trim();
  if (!transcript) {
   status(actionStatus, '전사문을 입력해 주세요.', true);
   return;
  }
  if (await analyze({title, transcript}) && find('#feedback-transcript').value.trim() === transcript) {
   transcriptForm.reset();
   if (titleInput.value.trim() === title) titleInput.value = '';
  }
 });

 tab.addEventListener('click', checkSession);
 const selectTabFromUrl = () => {
  if (location.hash === '#interview-feedback' || (!location.hash && new URLSearchParams(location.search).get('tab') === 'interview-feedback')) tab.click();
 };
 window.addEventListener('hashchange', selectTabFromUrl);
 window.addEventListener('pageshow', event => {
  if (event.persisted && unlocked) sessionExpired();
 });
 document.addEventListener('visibilitychange', () => {
  if (!document.hidden && unlocked && sessionExpiresAt && Date.now() >= sessionExpiresAt) sessionExpired();
 });
 selectTabFromUrl();
})();

