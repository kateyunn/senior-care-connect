/* =========================================================
   우리 요양원 아침 안부 (Senior Care Connect) - 메인 애플리케이션
   - Firebase 설정이 있으면 Firebase (Auth + Firestore + Storage) 사용
   - 설정이 없으면 로컬 실시간 모드 (localStorage + BroadcastChannel)로 즉시 동작
   ========================================================= */

const STORAGE_KEYS = {
  RESIDENTS: 'scc_residents_v1',
  CHECKS: 'scc_daily_checks_v1',
  TABLET_RESIDENT: 'scc_tablet_resident_id_v1',
  ADMIN_USER: 'scc_demo_admin_v1',
  SEEDED: 'scc_seeded_v1',
};

const MAX_RECORDING_SECONDS = 60;
const SYNC_CHANNEL_NAME = 'senior_care_connect_sync_v1';

const appState = {
  mode: 'local', // 'local' | 'firebase'
  currentView: 'tablet', // 'tablet' | 'login' | 'admin'
  activeTab: 'dashboard', // 'dashboard' | 'residents' | 'history'
  dashboardFilter: 'all',
  dashboardSearch: '',
  selectedHistoryDate: getTodayDateStr(),
  tabletResidentId: null,
  currentUser: null,
  residents: [],
  dailyChecks: [],
  // 음성 녹음 상태
  mediaRecorder: null,
  audioChunks: [],
  recordingInterval: null,
  recordingSeconds: 0,
  isRecording: false,
  // Firebase 인스턴스 (Firebase 모드일 때만 사용)
  fb: null,
  unsubResidents: null,
  unsubChecks: null,
  lastUrgentCheckKey: null,
};

const syncChannel = typeof BroadcastChannel !== 'undefined'
  ? new BroadcastChannel(SYNC_CHANNEL_NAME)
  : null;

// =========================================================
// 유틸리티 함수
// =========================================================
function getTodayDateStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getYesterdayDateStr() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatKoreanDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dateObj = new Date(y, m - 1, d);
  const weekdays = ['일', '월', '화', '수', '목', '금', '토'];
  return `${y}년 ${m}월 ${d}일 (${weekdays[dateObj.getDay()]})`;
}

function formatTime(isoOrDate) {
  if (!isoOrDate) return '-';
  const d = typeof isoOrDate === 'string' || typeof isoOrDate === 'number'
    ? new Date(isoOrDate)
    : isoOrDate.toDate ? isoOrDate.toDate() : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
}

function generateId(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function isFirebaseConfigured() {
  const cfg = window.FIREBASE_CONFIG;
  return Boolean(
    cfg &&
    cfg.apiKey &&
    !String(cfg.apiKey).includes('여기에') &&
    cfg.projectId &&
    !String(cfg.projectId).includes('여기에')
  );
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function playUrgentChime() {
  const toggle = document.getElementById('toggle-sound-alert');
  if (toggle && !toggle.checked) return;

  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    [660, 880].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.18);
      gain.gain.setValueAtTime(0.15, now + idx * 0.18);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.18 + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.18);
      osc.stop(now + idx * 0.18 + 0.26);
    });
  } catch {
    // 브라우저 자동재생 정책 등으로 오디오 컨텍스트가 차단된 경우 무시
  }
}

// =========================================================
// 데이터 저장소 (로컬 모드 & Firebase 모드 통합)
// =========================================================
function seedLocalDemoData(force = false) {
  if (!force && localStorage.getItem(STORAGE_KEYS.SEEDED)) return;

  const today = getTodayDateStr();
  const yesterday = getYesterdayDateStr();
  const nowIso = new Date().toISOString();

  const sampleResidents = [
    { residentId: 'res_101', name: '김영희', roomNumber: '101호', isActive: true, createdAt: nowIso },
    { residentId: 'res_102', name: '박철수', roomNumber: '102호', isActive: true, createdAt: nowIso },
    { residentId: 'res_103', name: '이순자', roomNumber: '103호', isActive: true, createdAt: nowIso },
    { residentId: 'res_104', name: '최만수', roomNumber: '104호', isActive: true, createdAt: nowIso },
    { residentId: 'res_105', name: '정수연', roomNumber: '105호', isActive: true, createdAt: nowIso },
    { residentId: 'res_106', name: '한길동', roomNumber: '106호', isActive: true, createdAt: nowIso },
  ];

  const t1 = new Date(); t1.setHours(7, 45, 0, 0);
  const t2 = new Date(); t2.setHours(8, 10, 0, 0);
  const t3 = new Date(); t3.setHours(8, 22, 0, 0);

  const sampleChecks = [
    {
      checkInId: `${today}_res_101`,
      residentId: 'res_101',
      date: today,
      status: '좋아요',
      responseTime: t1.toISOString(),
      audioUrl: '',
      audioCreatedAt: null,
    },
    {
      checkInId: `${today}_res_102`,
      residentId: 'res_102',
      date: today,
      status: '아파요',
      responseTime: t2.toISOString(),
      audioUrl: '',
      audioCreatedAt: null,
    },
    {
      checkInId: `${today}_res_103`,
      residentId: 'res_103',
      date: today,
      status: '도와주세요',
      responseTime: t3.toISOString(),
      audioUrl: '',
      audioCreatedAt: null,
    },
    // 어제 샘플 기록
    {
      checkInId: `${yesterday}_res_101`,
      residentId: 'res_101',
      date: yesterday,
      status: '좋아요',
      responseTime: new Date(Date.now() - 86400000).toISOString(),
      audioUrl: '',
      audioCreatedAt: null,
    },
    {
      checkInId: `${yesterday}_res_102`,
      residentId: 'res_102',
      date: yesterday,
      status: '좋아요',
      responseTime: new Date(Date.now() - 86400000).toISOString(),
      audioUrl: '',
      audioCreatedAt: null,
    },
  ];

  localStorage.setItem(STORAGE_KEYS.RESIDENTS, JSON.stringify(sampleResidents));
  localStorage.setItem(STORAGE_KEYS.CHECKS, JSON.stringify(sampleChecks));
  localStorage.setItem(STORAGE_KEYS.SEEDED, '1');
}

function loadLocalData() {
  seedLocalDemoData(false);
  try {
    appState.residents = JSON.parse(localStorage.getItem(STORAGE_KEYS.RESIDENTS) || '[]');
    appState.dailyChecks = JSON.parse(localStorage.getItem(STORAGE_KEYS.CHECKS) || '[]');
  } catch {
    appState.residents = [];
    appState.dailyChecks = [];
  }
}

function saveLocalResidents(residents) {
  appState.residents = residents;
  localStorage.setItem(STORAGE_KEYS.RESIDENTS, JSON.stringify(residents));
  broadcastLocalSync('residents_updated');
}

function saveLocalChecks(checks, urgentPayload = null) {
  appState.dailyChecks = checks;
  localStorage.setItem(STORAGE_KEYS.CHECKS, JSON.stringify(checks));
  broadcastLocalSync('checks_updated', urgentPayload);
}

function broadcastLocalSync(type, payload = null) {
  if (syncChannel) {
    syncChannel.postMessage({ type, payload, timestamp: Date.now() });
  }
}

// =========================================================
// Firebase 초기화 (설정이 입력된 경우에만 활성화)
// =========================================================
async function initFirebaseMode() {
  const { initializeApp } = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js');
  const authMod = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js');
  const fsMod = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js');
  const stMod = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js');

  const app = initializeApp(window.FIREBASE_CONFIG);
  const auth = authMod.getAuth(app);
  const db = fsMod.getFirestore(app);
  const storage = stMod.getStorage(app);

  appState.mode = 'firebase';
  appState.fb = { app, auth, db, storage, authMod, fsMod, stMod };

  // 실시간 어르신 명단 구독
  const residentsQuery = fsMod.query(fsMod.collection(db, 'residents'), fsMod.orderBy('roomNumber'));
  appState.unsubResidents = fsMod.onSnapshot(residentsQuery, (snapshot) => {
    appState.residents = snapshot.docs.map((docSnap) => ({
      residentId: docSnap.id,
      ...docSnap.data(),
    }));
    renderAllViews();
  });

  // 실시간 아침 안부 기록 구독
  const checksQuery = fsMod.collection(db, 'dailyChecks');
  appState.unsubChecks = fsMod.onSnapshot(checksQuery, (snapshot) => {
    const prevChecks = appState.dailyChecks;
    appState.dailyChecks = snapshot.docs.map((docSnap) => ({
      checkInId: docSnap.id,
      ...docSnap.data(),
    }));

    // 새 긴급 응답 감지 (관리자 화면일 때)
    if (appState.currentView === 'admin') {
      const today = getTodayDateStr();
      snapshot.docChanges().forEach((change) => {
        if (change.type === 'added' || change.type === 'modified') {
          const data = change.doc.data();
          if (data.date === today && (data.status === '아파요' || data.status === '도와주세요')) {
            const old = prevChecks.find((c) => c.checkInId === change.doc.id);
            if (!old || old.status !== data.status || old.responseTime !== data.responseTime) {
              triggerUrgentAlert(data.residentId, data.status);
            }
          }
        }
      });
    }
    renderAllViews();
  });

  // 로그인 상태 감시
  authMod.onAuthStateChanged(auth, async (user) => {
    if (user) {
      appState.currentUser = {
        uid: user.uid,
        name: user.displayName || '요양보호사',
        email: user.email || '',
      };
      // staff 컬렉션에 기록
      await fsMod.setDoc(
        fsMod.doc(db, 'staff', user.uid),
        {
          uid: user.uid,
          name: appState.currentUser.name,
          email: appState.currentUser.email,
          role: 'caregiver',
          createdAt: fsMod.serverTimestamp(),
        },
        { merge: true }
      );
      if (appState.currentView === 'login') {
        switchView('admin');
      }
    } else {
      appState.currentUser = null;
      if (appState.currentView === 'admin') {
        switchView('login');
      }
    }
    renderAdminHeader();
  });
}

// =========================================================
// 데이터 CRUD (모드에 따라 자동 분기)
// =========================================================
async function submitCheckInStatus(residentId, status) {
  const today = getTodayDateStr();
  const checkInId = `${today}_${residentId}`;
  const nowIso = new Date().toISOString();

  if (appState.mode === 'firebase') {
    const { db, fsMod } = appState.fb;
    await fsMod.setDoc(
      fsMod.doc(db, 'dailyChecks', checkInId),
      {
        residentId,
        date: today,
        status,
        responseTime: nowIso,
      },
      { merge: true }
    );
  } else {
    const checks = [...appState.dailyChecks];
    const idx = checks.findIndex((c) => c.checkInId === checkInId);
    if (idx >= 0) {
      checks[idx] = { ...checks[idx], status, responseTime: nowIso };
    } else {
      checks.push({
        checkInId,
        residentId,
        date: today,
        status,
        responseTime: nowIso,
        audioUrl: '',
        audioCreatedAt: null,
      });
    }
    const urgentPayload = (status === '아파요' || status === '도와주세요')
      ? { residentId, status, responseTime: nowIso }
      : null;
    saveLocalChecks(checks, urgentPayload);
    if (urgentPayload && appState.currentView === 'admin') {
      triggerUrgentAlert(residentId, status);
    }
  }
}

async function submitVoiceRecording(residentId, audioBlob) {
  const today = getTodayDateStr();
  const checkInId = `${today}_${residentId}`;
  const nowIso = new Date().toISOString();

  if (appState.mode === 'firebase') {
    const { db, storage, fsMod, stMod } = appState.fb;
    const fileRef = stMod.ref(storage, `voice-messages/${today}/${residentId}_${Date.now()}.webm`);
    await stMod.uploadBytes(fileRef, audioBlob);
    const downloadUrl = await stMod.getDownloadURL(fileRef);

    const existing = appState.dailyChecks.find((c) => c.checkInId === checkInId);
    await fsMod.setDoc(
      fsMod.doc(db, 'dailyChecks', checkInId),
      {
        residentId,
        date: today,
        status: existing?.status || '미응답',
        responseTime: existing?.responseTime || nowIso,
        audioUrl: downloadUrl,
        audioCreatedAt: nowIso,
      },
      { merge: true }
    );
  } else {
    const dataUrl = await blobToDataUrl(audioBlob);
    const checks = [...appState.dailyChecks];
    const idx = checks.findIndex((c) => c.checkInId === checkInId);
    if (idx >= 0) {
      checks[idx] = {
        ...checks[idx],
        audioUrl: dataUrl,
        audioCreatedAt: nowIso,
      };
    } else {
      checks.push({
        checkInId,
        residentId,
        date: today,
        status: '미응답',
        responseTime: null,
        audioUrl: dataUrl,
        audioCreatedAt: nowIso,
      });
    }
    saveLocalChecks(checks);
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function saveResident({ residentId, name, roomNumber, isActive }) {
  if (appState.mode === 'firebase') {
    const { db, fsMod } = appState.fb;
    if (residentId) {
      await fsMod.updateDoc(fsMod.doc(db, 'residents', residentId), {
        name,
        roomNumber,
        isActive,
      });
    } else {
      await fsMod.addDoc(fsMod.collection(db, 'residents'), {
        name,
        roomNumber,
        isActive,
        createdAt: new Date().toISOString(),
      });
    }
  } else {
    const list = [...appState.residents];
    if (residentId) {
      const idx = list.findIndex((r) => r.residentId === residentId);
      if (idx >= 0) {
        list[idx] = { ...list[idx], name, roomNumber, isActive };
      }
    } else {
      list.push({
        residentId: generateId('res'),
        name,
        roomNumber,
        isActive,
        createdAt: new Date().toISOString(),
      });
    }
    saveLocalResidents(list);
    renderAllViews();
  }
}

async function deleteResident(residentId) {
  if (appState.mode === 'firebase') {
    const { db, fsMod } = appState.fb;
    await fsMod.deleteDoc(fsMod.doc(db, 'residents', residentId));
  } else {
    const list = appState.residents.filter((r) => r.residentId !== residentId);
    saveLocalResidents(list);
    renderAllViews();
  }
}

// =========================================================
// 화면 전환 및 라우팅
// =========================================================
function switchView(viewName) {
  appState.currentView = viewName;
  document.getElementById('tablet-view').classList.toggle('hidden', viewName !== 'tablet');
  document.getElementById('admin-login-view').classList.toggle('hidden', viewName !== 'login');
  document.getElementById('admin-app-view').classList.toggle('hidden', viewName !== 'admin');

  if (viewName === 'tablet') {
    renderTabletView();
  } else if (viewName === 'login') {
    renderLoginView();
  } else if (viewName === 'admin') {
    renderAdminHeader();
    renderDashboard();
    renderResidentsTable();
    renderHistoryTab();
  }
}

function switchAdminTab(tabName) {
  appState.activeTab = tabName;
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.getElementById('tab-dashboard').classList.toggle('hidden', tabName !== 'dashboard');
  document.getElementById('tab-residents').classList.toggle('hidden', tabName !== 'residents');
  document.getElementById('tab-history').classList.toggle('hidden', tabName !== 'history');

  if (tabName === 'dashboard') renderDashboard();
  if (tabName === 'residents') renderResidentsTable();
  if (tabName === 'history') renderHistoryTab();
}

// =========================================================
// 화면 A: 어르신용 태블릿 렌더링 & 동작
// =========================================================
function getSelectedTabletResident() {
  const activeResidents = appState.residents.filter((r) => r.isActive);
  if (appState.tabletResidentId) {
    const found = appState.residents.find((r) => r.residentId === appState.tabletResidentId);
    if (found) return found;
  }
  if (activeResidents.length > 0) {
    appState.tabletResidentId = activeResidents[0].residentId;
    localStorage.setItem(STORAGE_KEYS.TABLET_RESIDENT, appState.tabletResidentId);
    return activeResidents[0];
  }
  return null;
}

function renderTabletView() {
  const today = getTodayDateStr();
  document.getElementById('tablet-today-date').textContent = formatKoreanDate(today);

  const resident = getSelectedTabletResident();
  const roomEl = document.getElementById('tablet-room-badge');
  const nameEl = document.getElementById('tablet-resident-name');
  const statusBarEl = document.getElementById('tablet-current-status-bar');

  if (!resident) {
    roomEl.textContent = '어르신 미등록';
    nameEl.textContent = '관리자 화면에서 어르신을 먼저 등록해 주세요';
    statusBarEl.classList.add('hidden');
    return;
  }

  roomEl.textContent = resident.roomNumber;
  nameEl.textContent = `${resident.name} 어르신, 안녕하세요`;

  const todayCheck = appState.dailyChecks.find(
    (c) => c.date === today && c.residentId === resident.residentId
  );

  // 버튼 선택 상태 초기화 및 반영
  document.querySelectorAll('.status-btn').forEach((btn) => {
    btn.classList.toggle('selected', todayCheck?.status === btn.dataset.status);
  });

  if (todayCheck && (todayCheck.status !== '미응답' || todayCheck.audioUrl)) {
    const parts = [];
    if (todayCheck.status && todayCheck.status !== '미응답') {
      parts.push(`오늘 선택: ${todayCheck.status} (${formatTime(todayCheck.responseTime)})`);
    }
    if (todayCheck.audioUrl) {
      parts.push(`🎤 음성 녹음 저장됨 (${formatTime(todayCheck.audioCreatedAt)})`);
    }
    statusBarEl.textContent = parts.join('  |  ');
    statusBarEl.classList.remove('hidden');
  } else {
    statusBarEl.classList.add('hidden');
  }
}

let feedbackTimer = null;
function showTabletFeedback(emoji, title, subtitle) {
  const overlay = document.getElementById('tablet-feedback-overlay');
  document.getElementById('feedback-emoji').textContent = emoji;
  document.getElementById('feedback-title').textContent = title;
  document.getElementById('feedback-subtitle').textContent = subtitle;
  overlay.classList.remove('hidden');

  clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => {
    overlay.classList.add('hidden');
  }, 3500);
}

async function handleStatusButtonClick(status) {
  const resident = getSelectedTabletResident();
  if (!resident) {
    openTabletSetupModal();
    return;
  }

  await submitCheckInStatus(resident.residentId, status);
  renderTabletView();

  const feedbackMap = {
    '좋아요': {
      emoji: '😊',
      title: '좋아요! 응답이 전달되었습니다',
      subtitle: `${resident.name} 어르신의 건강한 아침을 알려드렸어요.`,
    },
    '아파요': {
      emoji: '🤒',
      title: '아파요! 바로 알려드렸습니다',
      subtitle: '요양보호사 선생님이 곧 확인하러 오실 거예요.',
    },
    '도와주세요': {
      emoji: '🆘',
      title: '도움 요청이 전달되었습니다!',
      subtitle: '요양보호사 선생님이 빠르게 찾아뵙겠습니다.',
    },
  };

  const info = feedbackMap[status];
  showTabletFeedback(info.emoji, info.title, info.subtitle);
}

// =========================================================
// 기능 2: 음성 녹음 (MediaRecorder)
// =========================================================
async function toggleVoiceRecording() {
  const resident = getSelectedTabletResident();
  if (!resident) {
    openTabletSetupModal();
    return;
  }

  if (appState.isRecording) {
    stopVoiceRecording();
    return;
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showMicHelpModal('이 브라우저는 음성 녹음 기능을 지원하지 않습니다. Chrome 또는 Edge 브라우저를 사용해 주세요.');
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mediaRecorder = new MediaRecorder(stream);
    appState.mediaRecorder = mediaRecorder;
    appState.audioChunks = [];
    appState.recordingSeconds = 0;
    appState.isRecording = true;

    mediaRecorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        appState.audioChunks.push(event.data);
      }
    };

    mediaRecorder.onstop = async () => {
      stream.getTracks().forEach((track) => track.stop());
      clearInterval(appState.recordingInterval);
      appState.isRecording = false;
      updateRecordingUI(false);

      const audioBlob = new Blob(appState.audioChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
      if (audioBlob.size > 0) {
        await submitVoiceRecording(resident.residentId, audioBlob);
        renderTabletView();
        showTabletFeedback(
          '🎤',
          '음성 녹음이 저장되었습니다!',
          '요양보호사 선생님 PC로 안전하게 전달되었어요.'
        );
      }
    };

    mediaRecorder.start();
    updateRecordingUI(true);

    appState.recordingInterval = setInterval(() => {
      appState.recordingSeconds += 1;
      const mins = String(Math.floor(appState.recordingSeconds / 60)).padStart(2, '0');
      const secs = String(appState.recordingSeconds % 60).padStart(2, '0');
      document.getElementById('recording-timer').textContent = `${mins}:${secs}`;

      if (appState.recordingSeconds >= MAX_RECORDING_SECONDS) {
        stopVoiceRecording();
      }
    }, 1000);
  } catch (err) {
    appState.isRecording = false;
    updateRecordingUI(false);
    showMicHelpModal(`마이크 접근이 거부되었거나 장치를 찾을 수 없습니다. (${err.message || err.name})`);
  }
}

function stopVoiceRecording() {
  if (appState.mediaRecorder && appState.mediaRecorder.state !== 'inactive') {
    appState.mediaRecorder.stop();
  }
}

function updateRecordingUI(isRecording) {
  const btn = document.getElementById('btn-record-voice');
  const label = document.getElementById('voice-btn-text');
  const indicator = document.getElementById('recording-indicator');

  btn.classList.toggle('recording', isRecording);
  btn.setAttribute('aria-pressed', String(isRecording));
  label.textContent = isRecording ? '⏹️ 녹음 중지 및 저장' : '말씀 녹음하기';
  indicator.classList.toggle('hidden', !isRecording);
  if (!isRecording) {
    document.getElementById('recording-timer').textContent = '00:00';
  }
}

function showMicHelpModal(detail) {
  document.getElementById('mic-error-detail').textContent = detail;
  document.getElementById('mic-help-modal').classList.remove('hidden');
}

// =========================================================
// 화면 B: 관리자 로그인
// =========================================================
function renderLoginView() {
  const noticeEl = document.getElementById('auth-mode-notice');
  const btnLabel = document.getElementById('google-login-btn-label');
  const errEl = document.getElementById('login-error-msg');
  errEl.classList.add('hidden');

  if (appState.mode === 'firebase') {
    noticeEl.innerHTML = '<strong>Firebase 연결됨</strong><br/>등록된 요양보호사 Google 계정으로 로그인하세요.';
    btnLabel.textContent = 'Google 계정으로 로그인';
  } else {
    noticeEl.innerHTML = '<strong>로컬 실시간 데모 모드</strong><br/>Firebase 설정 전이므로 바로 테스트할 수 있는 요양보호사 데모 로그인으로 동작합니다.';
    btnLabel.textContent = 'Google 계정으로 로그인 (데모)';
  }
}

async function handleGoogleLogin() {
  const errEl = document.getElementById('login-error-msg');
  errEl.classList.add('hidden');

  if (appState.mode === 'firebase') {
    try {
      const { auth, authMod } = appState.fb;
      const provider = new authMod.GoogleAuthProvider();
      await authMod.signInWithPopup(auth, provider);
    } catch (err) {
      errEl.textContent = `로그인 중 오류가 발생했습니다: ${err.message}`;
      errEl.classList.remove('hidden');
    }
  } else {
    const demoUser = {
      uid: 'demo_staff_1',
      name: '김미영 요양보호사',
      email: 'caregiver@seniorcare.local',
    };
    appState.currentUser = demoUser;
    localStorage.setItem(STORAGE_KEYS.ADMIN_USER, JSON.stringify(demoUser));
    switchView('admin');
  }
}

async function handleLogout() {
  if (appState.mode === 'firebase') {
    const { auth, authMod } = appState.fb;
    await authMod.signOut(auth);
  } else {
    appState.currentUser = null;
    localStorage.removeItem(STORAGE_KEYS.ADMIN_USER);
    switchView('login');
  }
}

// =========================================================
// 화면 C: 관리자 대시보드 렌더링
// =========================================================
function renderAdminHeader() {
  const badge = document.getElementById('admin-connection-badge');
  const userEl = document.getElementById('admin-user-name');
  const resetBtn = document.getElementById('btn-reset-demo-data');

  if (appState.mode === 'firebase') {
    badge.textContent = 'Firebase 실시간 연결';
    resetBtn.classList.add('hidden');
  } else {
    badge.textContent = '로컬 실시간 모드';
    resetBtn.classList.remove('hidden');
  }

  userEl.textContent = appState.currentUser ? appState.currentUser.name : '요양보호사';
}

function getDailyMergedRows(dateStr) {
  const activeResidents = appState.residents
    .filter((r) => r.isActive)
    .sort((a, b) => a.roomNumber.localeCompare(b.roomNumber, 'ko'));

  const checksForDate = appState.dailyChecks.filter((c) => c.date === dateStr);
  const checkMap = new Map(checksForDate.map((c) => [c.residentId, c]));

  return activeResidents.map((res) => {
    const chk = checkMap.get(res.residentId);
    return {
      resident: res,
      status: chk?.status || '미응답',
      responseTime: chk?.responseTime || null,
      audioUrl: chk?.audioUrl || '',
      audioCreatedAt: chk?.audioCreatedAt || null,
    };
  });
}

function getStatusPillHtml(status) {
  const map = {
    '좋아요': { cls: 'pill-good', icon: '🟢' },
    '아파요': { cls: 'pill-sick', icon: '🔴' },
    '도와주세요': { cls: 'pill-help', icon: '🟠' },
    '미응답': { cls: 'pill-none', icon: '⚪' },
  };
  const info = map[status] || map['미응답'];
  return `<span class="status-pill ${info.cls}">${info.icon} ${escapeHtml(status)}</span>`;
}

function renderDashboard() {
  const today = getTodayDateStr();
  document.getElementById('dashboard-today-date').textContent = formatKoreanDate(today);

  const rows = getDailyMergedRows(today);
  const total = rows.length;
  const goodCount = rows.filter((r) => r.status === '좋아요').length;
  const sickCount = rows.filter((r) => r.status === '아파요').length;
  const helpCount = rows.filter((r) => r.status === '도와주세요').length;
  const noneCount = rows.filter((r) => r.status === '미응답').length;
  const voiceCount = rows.filter((r) => Boolean(r.audioUrl)).length;
  const respondedCount = total - noneCount;

  document.getElementById('metric-total').textContent = `${total}명`;
  document.getElementById('metric-responded').textContent = `${respondedCount}명`;
  document.getElementById('metric-unanswered').textContent = `${noneCount}명`;

  document.getElementById('count-all').textContent = total;
  document.getElementById('count-good').textContent = goodCount;
  document.getElementById('count-sick').textContent = sickCount;
  document.getElementById('count-help').textContent = helpCount;
  document.getElementById('count-none').textContent = noneCount;
  document.getElementById('count-voice').textContent = voiceCount;

  // 필터 & 검색 적용
  const filter = appState.dashboardFilter;
  const keyword = appState.dashboardSearch.trim().toLowerCase();

  let filtered = rows.filter((item) => {
    if (filter === 'voice') return Boolean(item.audioUrl);
    if (filter !== 'all') return item.status === filter;
    return true;
  });

  if (keyword) {
    filtered = filtered.filter(
      (item) =>
        item.resident.name.toLowerCase().includes(keyword) ||
        item.resident.roomNumber.toLowerCase().includes(keyword)
    );
  }

  // 긴급 상태 우선 정렬: 아파요 > 도와주세요 > 미응답 > 좋아요
  const priority = { '아파요': 0, '도와주세요': 1, '미응답': 2, '좋아요': 3 };
  filtered.sort((a, b) => {
    const pa = priority[a.status] ?? 9;
    const pb = priority[b.status] ?? 9;
    if (pa !== pb) return pa - pb;
    return a.resident.roomNumber.localeCompare(b.resident.roomNumber, 'ko');
  });

  const filterLabelMap = {
    all: '전체',
    '좋아요': '좋아요',
    '아파요': '아파요',
    '도와주세요': '도와주세요',
    '미응답': '미응답',
    voice: '음성 녹음 있음',
  };
  document.getElementById('dashboard-list-title').textContent =
    `어르신별 아침 안부 현황 (${filterLabelMap[filter] || '전체'})`;

  const tbody = document.getElementById('dashboard-table-body');
  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-state">조건에 해당하는 어르신이 없습니다.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((item) => {
      const rowClass =
        item.status === '아파요'
          ? 'row-urgent-sick'
          : item.status === '도와주세요'
            ? 'row-urgent-help'
            : '';

      const audioHtml = item.audioUrl
        ? `<audio class="audio-player-inline" controls src="${escapeHtml(item.audioUrl)}"></audio>`
        : `<span class="text-gray">-</span>`;

      return `
        <tr class="${rowClass}">
          <td><strong>${escapeHtml(item.resident.roomNumber)}</strong></td>
          <td><strong>${escapeHtml(item.resident.name)}</strong></td>
          <td>${getStatusPillHtml(item.status)}</td>
          <td>${item.responseTime ? escapeHtml(formatTime(item.responseTime)) : '-'}</td>
          <td>${audioHtml}</td>
          <td>
            <button class="btn-secondary btn-sm btn-open-resident-tablet" type="button" data-id="${escapeHtml(item.resident.residentId)}">
              📱 태블릿 열기
            </button>
          </td>
        </tr>
      `;
    })
    .join('');
}

function triggerUrgentAlert(residentId, status) {
  const resident = appState.residents.find((r) => r.residentId === residentId);
  const nameText = resident ? `${resident.roomNumber} ${resident.name}` : '어르신';
  const banner = document.getElementById('urgent-alert-banner');
  const textEl = document.getElementById('urgent-alert-text');
  textEl.textContent = `🚨 긴급 알림: [${nameText}] 어르신이 '${status}' 버튼을 눌렀습니다!`;
  banner.classList.remove('hidden');
  playUrgentChime();
}

// =========================================================
// 화면 D: 어르신 명단 관리
// =========================================================
function renderResidentsTable() {
  const tbody = document.getElementById('residents-table-body');
  const sorted = [...appState.residents].sort((a, b) =>
    a.roomNumber.localeCompare(b.roomNumber, 'ko')
  );

  if (sorted.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-state">등록된 어르신이 없습니다. '+ 어르신 등록' 버튼을 눌러 추가해 주세요.</td></tr>`;
    return;
  }

  tbody.innerHTML = sorted
    .map((res) => {
      const statusBadge = res.isActive
        ? `<span class="active-badge active-yes">사용 중</span>`
        : `<span class="active-badge active-no">비활성</span>`;
      const createdDate = res.createdAt ? String(res.createdAt).slice(0, 10) : '-';

      return `
        <tr>
          <td><strong>${escapeHtml(res.roomNumber)}</strong></td>
          <td><strong>${escapeHtml(res.name)}</strong></td>
          <td>${statusBadge}</td>
          <td>${escapeHtml(createdDate)}</td>
          <td>
            <button class="btn-secondary btn-sm btn-open-resident-tablet" type="button" data-id="${escapeHtml(res.residentId)}">
              📱 태블릿 열기
            </button>
          </td>
          <td>
            <div class="action-btn-group">
              <button class="btn-outline btn-sm btn-edit-resident" type="button" data-id="${escapeHtml(res.residentId)}">수정</button>
              <button class="btn-outline btn-sm btn-toggle-resident" type="button" data-id="${escapeHtml(res.residentId)}">
                ${res.isActive ? '비활성화' : '활성화'}
              </button>
              <button class="btn-danger-outline btn-sm btn-delete-resident" type="button" data-id="${escapeHtml(res.residentId)}">삭제</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}

function openResidentModal(residentId = null) {
  const titleEl = document.getElementById('resident-modal-title');
  const idInput = document.getElementById('resident-form-id');
  const nameInput = document.getElementById('resident-name-input');
  const roomInput = document.getElementById('resident-room-input');
  const activeInput = document.getElementById('resident-active-input');

  if (residentId) {
    const res = appState.residents.find((r) => r.residentId === residentId);
    if (!res) return;
    titleEl.textContent = '어르신 정보 수정';
    idInput.value = res.residentId;
    nameInput.value = res.name;
    roomInput.value = res.roomNumber;
    activeInput.checked = Boolean(res.isActive);
  } else {
    titleEl.textContent = '어르신 등록';
    idInput.value = '';
    nameInput.value = '';
    roomInput.value = '';
    activeInput.checked = true;
  }

  document.getElementById('resident-modal').classList.remove('hidden');
  nameInput.focus();
}

// =========================================================
// 화면 E: 날짜별 기록
// =========================================================
function renderHistoryTab() {
  const datePicker = document.getElementById('history-date-picker');
  datePicker.value = appState.selectedHistoryDate;

  const rows = getDailyMergedRows(appState.selectedHistoryDate);
  const good = rows.filter((r) => r.status === '좋아요').length;
  const sick = rows.filter((r) => r.status === '아파요').length;
  const help = rows.filter((r) => r.status === '도와주세요').length;
  const none = rows.filter((r) => r.status === '미응답').length;
  const voice = rows.filter((r) => Boolean(r.audioUrl)).length;

  document.getElementById('history-summary-strip').innerHTML = `
    <span>📅 ${escapeHtml(formatKoreanDate(appState.selectedHistoryDate))}</span>
    <span>🟢 좋아요 ${good}명</span>
    <span>🔴 아파요 ${sick}명</span>
    <span>🟠 도와주세요 ${help}명</span>
    <span>⚪ 미응답 ${none}명</span>
    <span>🔵 음성 녹음 ${voice}건</span>
  `;

  const tbody = document.getElementById('history-table-body');
  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="empty-state">등록된 어르신이 없습니다.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows
    .map((item) => {
      const audioHtml = item.audioUrl
        ? `<audio class="audio-player-inline" controls src="${escapeHtml(item.audioUrl)}"></audio>`
        : `<span class="text-gray">-</span>`;
      return `
        <tr>
          <td><strong>${escapeHtml(item.resident.roomNumber)}</strong></td>
          <td><strong>${escapeHtml(item.resident.name)}</strong></td>
          <td>${getStatusPillHtml(item.status)}</td>
          <td>${item.responseTime ? escapeHtml(formatTime(item.responseTime)) : '-'}</td>
          <td>${audioHtml}</td>
        </tr>
      `;
    })
    .join('');
}

// =========================================================
// 태블릿 어르신 연결 모달
// =========================================================
function openTabletSetupModal() {
  const select = document.getElementById('tablet-resident-select');
  const active = appState.residents
    .filter((r) => r.isActive)
    .sort((a, b) => a.roomNumber.localeCompare(b.roomNumber, 'ko'));

  if (active.length === 0) {
    select.innerHTML = `<option value="">등록된 어르신이 없습니다</option>`;
  } else {
    select.innerHTML = active
      .map(
        (r) =>
          `<option value="${escapeHtml(r.residentId)}" ${r.residentId === appState.tabletResidentId ? 'selected' : ''}>${escapeHtml(r.roomNumber)} - ${escapeHtml(r.name)} 어르신</option>`
      )
      .join('');
  }
  document.getElementById('tablet-setup-modal').classList.remove('hidden');
}

function renderAllViews() {
  if (appState.currentView === 'tablet') renderTabletView();
  if (appState.currentView === 'admin') {
    renderDashboard();
    renderResidentsTable();
    renderHistoryTab();
  }
}

// =========================================================
// 이벤트 리스너 바인딩
// =========================================================
function bindEvents() {
  // 태블릿 큰 상태 버튼 3개
  document.getElementById('btn-status-good').addEventListener('click', () => handleStatusButtonClick('좋아요'));
  document.getElementById('btn-status-sick').addEventListener('click', () => handleStatusButtonClick('아파요'));
  document.getElementById('btn-status-help').addEventListener('click', () => handleStatusButtonClick('도와주세요'));

  // 태블릿 음성 녹음
  document.getElementById('btn-record-voice').addEventListener('click', toggleVoiceRecording);

  // 태블릿 피드백 닫기
  document.getElementById('btn-close-feedback').addEventListener('click', () => {
    document.getElementById('tablet-feedback-overlay').classList.add('hidden');
  });

  // 태블릿 유틸리티 버튼
  document.getElementById('btn-tablet-setup').addEventListener('click', openTabletSetupModal);
  document.getElementById('btn-go-admin').addEventListener('click', () => {
    if (appState.currentUser) {
      switchView('admin');
    } else {
      switchView('login');
    }
  });

  // 태블릿 어르신 저장
  document.getElementById('btn-save-tablet-resident').addEventListener('click', () => {
    const selectedId = document.getElementById('tablet-resident-select').value;
    if (selectedId) {
      appState.tabletResidentId = selectedId;
      localStorage.setItem(STORAGE_KEYS.TABLET_RESIDENT, selectedId);
      renderTabletView();
    }
    document.getElementById('tablet-setup-modal').classList.add('hidden');
  });

  // 로그인 / 로그아웃
  document.getElementById('btn-google-login').addEventListener('click', handleGoogleLogin);
  document.getElementById('btn-back-to-tablet').addEventListener('click', () => switchView('tablet'));
  document.getElementById('btn-logout').addEventListener('click', handleLogout);
  document.getElementById('btn-open-tablet-view').addEventListener('click', () => switchView('tablet'));

  // 관리자 탭 전환
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchAdminTab(btn.dataset.tab));
  });

  // 대시보드 상태 필터 카드
  document.querySelectorAll('.stat-card').forEach((card) => {
    card.addEventListener('click', () => {
      document.querySelectorAll('.stat-card').forEach((c) => c.classList.remove('active'));
      card.classList.add('active');
      appState.dashboardFilter = card.dataset.filter;
      renderDashboard();
    });
  });

  // 대시보드 검색
  document.getElementById('dashboard-search').addEventListener('input', (e) => {
    appState.dashboardSearch = e.target.value;
    renderDashboard();
  });

  // 긴급 배너 닫기
  document.getElementById('btn-dismiss-urgent').addEventListener('click', () => {
    document.getElementById('urgent-alert-banner').classList.add('hidden');
  });

  // 어르신 등록 버튼
  document.getElementById('btn-add-resident').addEventListener('click', () => openResidentModal(null));

  // 샘플 데이터 초기화
  document.getElementById('btn-reset-demo-data').addEventListener('click', () => {
    if (confirm('샘플 어르신과 안부 기록을 초기 상태로 되돌릴까요?')) {
      seedLocalDemoData(true);
      loadLocalData();
      renderAllViews();
    }
  });

  // 어르신 폼 저장
  document.getElementById('resident-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const residentId = document.getElementById('resident-form-id').value || null;
    const name = document.getElementById('resident-name-input').value.trim();
    const roomNumber = document.getElementById('resident-room-input').value.trim();
    const isActive = document.getElementById('resident-active-input').checked;

    if (!name || !roomNumber) return;
    await saveResident({ residentId, name, roomNumber, isActive });
    document.getElementById('resident-modal').classList.add('hidden');
  });

  // 테이블 내 위임 이벤트 (어르신 수정/삭제/비활성/태블릿 열기)
  document.getElementById('admin-app-view').addEventListener('click', async (e) => {
    const openBtn = e.target.closest('.btn-open-resident-tablet');
    if (openBtn) {
      const id = openBtn.dataset.id;
      const url = `${window.location.pathname}?view=tablet&residentId=${encodeURIComponent(id)}`;
      window.open(url, '_blank');
      return;
    }

    const editBtn = e.target.closest('.btn-edit-resident');
    if (editBtn) {
      openResidentModal(editBtn.dataset.id);
      return;
    }

    const toggleBtn = e.target.closest('.btn-toggle-resident');
    if (toggleBtn) {
      const res = appState.residents.find((r) => r.residentId === toggleBtn.dataset.id);
      if (res) {
        await saveResident({
          residentId: res.residentId,
          name: res.name,
          roomNumber: res.roomNumber,
          isActive: !res.isActive,
        });
      }
      return;
    }

    const deleteBtn = e.target.closest('.btn-delete-resident');
    if (deleteBtn) {
      const res = appState.residents.find((r) => r.residentId === deleteBtn.dataset.id);
      if (res && confirm(`${res.roomNumber} ${res.name} 어르신을 명단에서 삭제할까요?`)) {
        await deleteResident(res.residentId);
      }
    }
  });

  // 날짜별 기록 컨트롤
  document.getElementById('history-date-picker').addEventListener('change', (e) => {
    if (e.target.value) {
      appState.selectedHistoryDate = e.target.value;
      renderHistoryTab();
    }
  });
  document.getElementById('btn-history-today').addEventListener('click', () => {
    appState.selectedHistoryDate = getTodayDateStr();
    renderHistoryTab();
  });
  document.getElementById('btn-history-yesterday').addEventListener('click', () => {
    appState.selectedHistoryDate = getYesterdayDateStr();
    renderHistoryTab();
  });

  // 모달 닫기 공통
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.closeModal).classList.add('hidden');
    });
  });

  // 로컬 모드 탭 간 실시간 동기화 (BroadcastChannel + storage)
  if (syncChannel) {
    syncChannel.onmessage = (event) => {
      if (appState.mode !== 'local') return;
      loadLocalData();
      if (event.data?.type === 'checks_updated' && event.data?.payload && appState.currentView === 'admin') {
        triggerUrgentAlert(event.data.payload.residentId, event.data.payload.status);
      }
      renderAllViews();
    };
  }

  window.addEventListener('storage', (e) => {
    if (appState.mode !== 'local') return;
    if (e.key === STORAGE_KEYS.RESIDENTS || e.key === STORAGE_KEYS.CHECKS) {
      loadLocalData();
      renderAllViews();
    }
  });
}

// =========================================================
// 앱 시작 (Bootstrapping)
// =========================================================
async function initApp() {
  bindEvents();

  // URL 파라미터 확인 (?view=tablet|admin&residentId=...)
  const params = new URLSearchParams(window.location.search);
  const paramResidentId = params.get('residentId');
  const paramView = params.get('view');

  appState.tabletResidentId =
    paramResidentId || localStorage.getItem(STORAGE_KEYS.TABLET_RESIDENT) || null;
  if (paramResidentId) {
    localStorage.setItem(STORAGE_KEYS.TABLET_RESIDENT, paramResidentId);
  }

  if (isFirebaseConfigured()) {
    try {
      await initFirebaseMode();
    } catch (err) {
      console.error('Firebase 초기화 실패, 로컬 모드로 전환합니다:', err);
      appState.mode = 'local';
      loadLocalData();
    }
  } else {
    appState.mode = 'local';
    loadLocalData();
    const savedDemoUser = localStorage.getItem(STORAGE_KEYS.ADMIN_USER);
    if (savedDemoUser) {
      try {
        appState.currentUser = JSON.parse(savedDemoUser);
      } catch {
        appState.currentUser = null;
      }
    }
  }

  if (paramView === 'admin') {
    switchView(appState.currentUser ? 'admin' : 'login');
  } else {
    switchView('tablet');
  }
}

initApp();
