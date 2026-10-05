/**
 * app.js
 * Power Team LIFF 行動端打卡應用程式邏輯
 */

// 請在此處填入您的 LIFF ID 與 GAS 部署 Web App URL
const APP_CONFIG = {
  LIFF_ID: '2011770495-NCS3BRFa', // LINE Developers 後台取得
  GAS_API_URL: 'https://liff.line.me/2011770495-NCS3BRFa' // Google Apps Script 發布為 Web App 的網址
};

// 應用程式狀態
const state = {
  lineUid: '',
  userName: '',
  group: 1,
  role: '組員',
  isBound: false,
  fbPost: false,
  counters: {
    strangerChat: 3,
    newListCount: 0,
    trustBuilding: 0,
    followUp: 0,
    meetingScheduled: 0,
    meetingFirst: 0,
    meetingMa: 0,
    meetingShow: 0,
    samples: 0,
    tickets: 0,
    newCustomer: 0,
    repeatCustomer: 0
  }
};

// 初始化執行
document.addEventListener('DOMContentLoaded', async () => {
  initDatePicker();
  bindUIEvents();
  initRouting();
  await initLiff();
  initRouting();
});

/**
 * 🌐 深度 URL 路由與入口識別 (支援 LINE liff.state、raw URL、Hash 及後端注入)
 */
function getTargetPage() {
  try {
    const fullHref = window.location.href || '';
    const search = window.location.search || '';
    const hash = window.location.hash || '';

    if (fullHref.includes('page=leaderboard') || fullHref.includes('page=report') || fullHref.includes('page=team') || fullHref.includes('tab=leaderboard')) {
      return 'leaderboard';
    }
    if (fullHref.includes('page=checkin') || fullHref.includes('tab=checkin')) {
      return 'checkin';
    }

    const urlParams = new URLSearchParams(search);
    let stateParam = urlParams.get('liff.state');
    if (!stateParam && hash.includes('liff.state=')) {
      const match = hash.match(/liff\.state=([^&]+)/);
      if (match && match[1]) stateParam = match[1];
    }

    if (stateParam) {
      try {
        let decoded = decodeURIComponent(stateParam);
        if (decoded.includes('%')) {
          try { decoded = decodeURIComponent(decoded); } catch (e) {}
        }
        if (decoded.includes('page=leaderboard') || decoded.includes('page=report') || decoded.includes('page=team')) {
          return 'leaderboard';
        }
        if (decoded.includes('page=checkin')) {
          return 'checkin';
        }
        const stateQuery = decoded.startsWith('?') ? decoded : (decoded.includes('?') ? decoded.substring(decoded.indexOf('?')) : '?' + decoded);
        const stateSp = new URLSearchParams(stateQuery);
        const p = stateSp.get('page') || stateSp.get('tab');
        if (p) {
          const pLower = p.toLowerCase();
          return (pLower === 'leaderboard' || pLower === 'report' || pLower === 'team' || pLower === 'lb') ? 'leaderboard' : 'checkin';
        }
      } catch (e) {}
    }

    const normalPage = urlParams.get('page') || urlParams.get('tab');
    if (normalPage) {
      const npLower = normalPage.toLowerCase();
      return (npLower === 'leaderboard' || npLower === 'report' || npLower === 'team' || npLower === 'lb') ? 'leaderboard' : 'checkin';
    }
  } catch (err) {
    console.warn('[getTargetPage Error]', err);
  }
  return 'checkin';
}

function initRouting() {
  const page = getTargetPage();
  switchTab(page, false);
}

/**
 * 初始化日期選擇器
 */
function initDatePicker() {
  const dateInput = document.getElementById('checkinDate');
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const todayStr = `${year}-${month}-${day}`;

  dateInput.value = todayStr;
  dateInput.max = todayStr; // 不可預填未來日期

  checkLateStatus();
  dateInput.addEventListener('change', checkLateStatus);
}

/**
 * 檢查是否為「補打卡」狀態
 */
function checkLateStatus() {
  const dateInput = document.getElementById('checkinDate');
  const lateBadge = document.getElementById('lateBadge');
  const btnSubmitText = document.getElementById('btnSubmitText');

  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const todayStr = `${year}-${month}-${day}`;

  const isPast = dateInput.value < todayStr;
  const isLateTonight = (dateInput.value === todayStr && now.getHours() >= 23);

  if (isPast || isLateTonight) {
    lateBadge.classList.remove('hidden');
    btnSubmitText.textContent = '送出補打卡 (標註補打卡)';
  } else {
    lateBadge.classList.add('hidden');
    btnSubmitText.textContent = '送出今日打卡';
  }
}

/**
 * 初始化 LINE LIFF SDK
 */
async function initLiff() {
  showLoading(true);
  try {
    if (APP_CONFIG.LIFF_ID && !APP_CONFIG.LIFF_ID.startsWith('YOUR_')) {
      await liff.init({ liffId: APP_CONFIG.LIFF_ID });
      if (!liff.isLoggedIn()) {
        liff.login();
        return;
      }
      const profile = await liff.getProfile();
      state.lineUid = profile.userId;
    } else {
      // 測試模式（本機瀏覽器未設定 LIFF 時的模擬 UID）
      state.lineUid = 'TEST_MOCK_USER_ID_001';
      console.log('⚠️ 處於開發/測試模式，使用模擬 UID:', state.lineUid);
    }

    // 向 GAS 請求成員名冊與目前綁定狀態
    await fetchMemberStatus();
  } catch (err) {
    console.error('LIFF 初始化失敗:', err);
    document.getElementById('userStatusText').textContent = 'LIFF 初始化失敗，請於 LINE 中開啟';
  } finally {
    showLoading(false);
  }
}

/**
 * 向 GAS 取得成員綁定狀態
 */
async function fetchMemberStatus() {
  if (!APP_CONFIG.GAS_API_URL || APP_CONFIG.GAS_API_URL.startsWith('YOUR_')) {
    // 示範用模擬資料
    state.userName = '阿湯哥';
    state.group = 2;
    state.role = '組員';
    state.isBound = true;
    updateUserBanner();
    return;
  }

  try {
    const res = await fetch(`${APP_CONFIG.GAS_API_URL}?action=getInitialData&lineUid=${state.lineUid}`);
    const data = await res.json();

    if (data.success) {
      if (data.isBound && data.currentMember) {
        state.userName = data.currentMember.name;
        state.group = data.currentMember.group;
        state.role = data.currentMember.role;
        state.isBound = true;
        updateUserBanner();
      } else {
        // 尚未綁定，彈出名單選單
        showBindModal(data.memberList || []);
      }
    }
  } catch (e) {
    console.error('讀取會員狀態出錯:', e);
  }
}

/**
 * 更新頂部身分 Banner
 */
function updateUserBanner() {
  const statusEl = document.getElementById('userStatusText');
  statusEl.textContent = `${state.userName} (${state.role}) ｜ 第 ${state.group} 小組`;
}

/**
 * 彈出綁定彈窗
 */
function showBindModal(memberList) {
  const modal = document.getElementById('bindModal');
  const select = document.getElementById('selectMember');
  select.innerHTML = '<option value="">-- 請點選您的名字 --</option>';

  // 只列出尚未綁定或名冊中的夥伴
  memberList.forEach(m => {
    const opt = document.createElement('option');
    opt.value = m.name;
    opt.textContent = `${m.name}（第 ${m.group} 組 - ${m.role}）`;
    select.appendChild(opt);
  });

  modal.classList.remove('hidden');
}

/**
 * 綁定 UI 事件監聽
 */
function bindUIEvents() {
  // FB 貼文/限動切換開關
  const btnFb = document.getElementById('btnFbPost');
  btnFb.addEventListener('click', () => {
    state.fbPost = !state.fbPost;
    if (state.fbPost) {
      btnFb.textContent = '已完成 ✔';
      btnFb.className = 'px-4 py-1.5 rounded-full text-xs font-bold transition border border-emerald-300 bg-emerald-500 text-white';
    } else {
      btnFb.textContent = '未發布 ✘';
      btnFb.className = 'px-4 py-1.5 rounded-full text-xs font-bold transition border border-slate-200 bg-slate-100 text-slate-500';
    }
  });

  // 計數器 +/- 按鈕
  document.querySelectorAll('.btn-step').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const target = btn.getAttribute('data-target');
      const delta = parseInt(btn.getAttribute('data-delta'), 10);
      if (state.counters[target] !== undefined) {
        state.counters[target] = Math.max(0, state.counters[target] + delta);
        const displayEl = document.getElementById(`txt_${target}`);
        if (displayEl) {
          displayEl.textContent = state.counters[target];
        }
      }
    });
  });

  // 身分綁定送出
  document.getElementById('btnConfirmBind').addEventListener('click', async () => {
    const selectedName = document.getElementById('selectMember').value;
    if (!selectedName) {
      alert('請先選擇您的名字');
      return;
    }

    showLoading(true);
    try {
      const res = await fetch(APP_CONFIG.GAS_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({
          action: 'bind',
          name: selectedName,
          lineUid: state.lineUid
        })
      });
      const data = await res.json();
      if (data.success) {
        state.userName = data.name;
        state.group = data.group;
        state.role = data.role;
        state.isBound = true;
        updateUserBanner();
        document.getElementById('bindModal').classList.add('hidden');
        alert(`綁定成功！歡迎 ${state.userName} 夥伴`);
      } else {
        alert(data.message || '綁定失敗，請重試');
      }
    } catch (e) {
      alert('網路連線失敗，請稍後再試');
    } finally {
      showLoading(false);
    }
  });

  // 每日打卡送出
  document.getElementById('btnSubmit').addEventListener('click', handleSubmit);

  // 一鍵 AI 個人週總結彈窗 (可選)
  document.getElementById('btnWeeklySummary')?.addEventListener('click', handleWeeklySummary);
  document.getElementById('btnCloseSummary')?.addEventListener('click', () => {
    document.getElementById('summaryModal')?.classList.add('hidden');
  });

  // 複製總結文字
  document.getElementById('btnCopySummary')?.addEventListener('click', () => {
    const text = document.getElementById('summaryContent')?.textContent || '';
    navigator.clipboard.writeText(text).then(() => {
      alert('已複製到剪貼簿！可直接貼在群組中分享 🎉');
    });
  });

  // === 團隊戰報 互動事件 ===
  const tabBtnCheckin = document.getElementById('tabBtnCheckin');
  const tabBtnLeaderboard = document.getElementById('tabBtnLeaderboard');
  if (tabBtnCheckin && tabBtnLeaderboard) {
    tabBtnCheckin.addEventListener('click', () => switchTab('checkin'));
    tabBtnLeaderboard.addEventListener('click', () => switchTab('leaderboard'));
  }

  document.querySelectorAll('.btn-group-filter').forEach(btn => {
    btn.addEventListener('click', () => {
      const group = btn.getAttribute('data-group');
      setLeaderboardGroup(group);
    });
  });

  document.querySelectorAll('.btn-period-filter').forEach(btn => {
    btn.addEventListener('click', () => {
      const period = btn.getAttribute('data-period');
      setLeaderboardPeriod(period);
    });
  });

  const selectHistoryWeek = document.getElementById('selectHistoryWeek');
  if (selectHistoryWeek) {
    selectHistoryWeek.addEventListener('change', (e) => {
      lbState.param = e.target.value;
      lbState.period = 'week';
      updatePeriodButtonUI('week');
      loadLeaderboardData();
    });
  }

  const btnRefresh = document.getElementById('btnRefreshLeaderboard');
  if (btnRefresh) {
    btnRefresh.addEventListener('click', () => {
      loadLeaderboardData(true);
    });
  }

  const btnNavToLeaderboard = document.getElementById('btnNavToLeaderboard');
  if (btnNavToLeaderboard) {
    btnNavToLeaderboard.addEventListener('click', () => switchTab('leaderboard'));
  }

  const btnNavToCheckin = document.getElementById('btnNavToCheckin');
  if (btnNavToCheckin) {
    btnNavToCheckin.addEventListener('click', () => switchTab('checkin'));
  }

  const selectSortBy = document.getElementById('selectSortBy');
  if (selectSortBy) {
    selectSortBy.addEventListener('change', (e) => {
      lbState.sortBy = e.target.value;
      if (lbState.currentData) {
        renderLeaderboardMembers();
      }
    });
  }
}

// 團隊戰況狀態
const lbState = {
  currentTab: 'checkin',
  group: 'all',
  period: 'week',
  param: 'current',
  sortBy: 'bv',
  cache: {},
  currentData: null
};

function switchTab(tab, updateUrl = true) {
  lbState.currentTab = tab;
  const tabCheckin = document.getElementById('tabBtnCheckin');
  const tabLb = document.getElementById('tabBtnLeaderboard');
  const viewCheckin = document.getElementById('viewCheckin');
  const viewLb = document.getElementById('viewLeaderboard');
  const footerSubmit = document.getElementById('footerSubmit');

  const headerIcon = document.getElementById('headerIcon');
  const headerText = document.getElementById('headerText');
  const btnWeeklySummary = document.getElementById('btnWeeklySummary');
  const btnNavToLeaderboard = document.getElementById('btnNavToLeaderboard');
  const btnNavToCheckin = document.getElementById('btnNavToCheckin');

  if (tab === 'checkin') {
    if (tabCheckin) tabCheckin.className = 'flex-1 py-2 text-xs font-bold rounded-xl transition-all duration-200 flex items-center justify-center gap-1.5 bg-white text-blue-600 shadow-sm';
    if (tabLb) tabLb.className = 'flex-1 py-2 text-xs font-bold rounded-xl transition-all duration-200 flex items-center justify-center gap-1.5 text-slate-500 hover:text-slate-800';
    
    if (headerIcon) headerIcon.textContent = '🔥';
    if (headerText) headerText.textContent = 'Power Team 行動打卡';
    if (btnWeeklySummary) btnWeeklySummary.classList.remove('hidden');
    if (btnNavToLeaderboard) btnNavToLeaderboard.classList.remove('hidden');
    if (btnNavToCheckin) btnNavToCheckin.classList.add('hidden');
    document.title = 'Power Team 每日行動打卡';

    if (viewCheckin) viewCheckin.classList.remove('hidden');
    if (footerSubmit) footerSubmit.classList.remove('hidden');
    if (viewLb) viewLb.classList.add('hidden');
  } else {
    if (tabLb) tabLb.className = 'flex-1 py-2 text-xs font-bold rounded-xl transition-all duration-200 flex items-center justify-center gap-1.5 bg-white text-indigo-600 shadow-sm';
    if (tabCheckin) tabCheckin.className = 'flex-1 py-2 text-xs font-bold rounded-xl transition-all duration-200 flex items-center justify-center gap-1.5 text-slate-500 hover:text-slate-800';

    if (headerIcon) headerIcon.textContent = '🏆';
    if (headerText) headerText.textContent = 'Power Team 團隊戰報';
    if (btnWeeklySummary) btnWeeklySummary.classList.add('hidden');
    if (btnNavToLeaderboard) btnNavToLeaderboard.classList.add('hidden');
    if (btnNavToCheckin) btnNavToCheckin.classList.remove('hidden');
    document.title = 'Power Team 團隊戰報';

    if (viewCheckin) viewCheckin.classList.add('hidden');
    if (footerSubmit) footerSubmit.classList.add('hidden');
    if (viewLb) viewLb.classList.remove('hidden');

    if (!lbState.currentData) {
      loadLeaderboardData();
    }
  }

  if (updateUrl && window.history && window.history.replaceState) {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('page', tab);
      window.history.replaceState({}, '', url.toString());
    } catch (e) {}
  }
}

function setLeaderboardGroup(group) {
  if (lbState.group === group) return;
  lbState.group = group;
  document.querySelectorAll('.btn-group-filter').forEach(btn => {
    if (btn.getAttribute('data-group') === group) {
      btn.className = 'btn-group-filter py-1.5 text-xs font-bold rounded-xl bg-blue-600 text-white shadow-xs transition';
    } else {
      btn.className = 'btn-group-filter py-1.5 text-xs font-bold rounded-xl bg-slate-100 text-slate-600 hover:bg-slate-200 transition';
    }
  });
  loadLeaderboardData();
}

function setLeaderboardPeriod(period) {
  if (lbState.period === period && lbState.param === 'current') return;
  lbState.period = period;
  lbState.param = 'current';
  const sel = document.getElementById('selectHistoryWeek');
  if (sel) sel.value = 'current';
  updatePeriodButtonUI(period);
  loadLeaderboardData();
}

function updatePeriodButtonUI(period) {
  document.querySelectorAll('.btn-period-filter').forEach(btn => {
    if (btn.getAttribute('data-period') === period && lbState.param === 'current') {
      btn.className = 'btn-period-filter py-1.5 text-xs font-bold rounded-xl bg-indigo-600 text-white shadow-xs transition';
    } else {
      btn.className = 'btn-period-filter py-1.5 text-xs font-bold rounded-xl bg-slate-100 text-slate-600 hover:bg-slate-200 transition';
    }
  });
}

async function loadLeaderboardData(forceRefresh) {
  const cacheKey = `${lbState.period}_${lbState.param}_${lbState.group}`;
  if (!forceRefresh && lbState.cache[cacheKey]) {
    lbState.currentData = lbState.cache[cacheKey];
    renderLeaderboard();
    return;
  }

  const refreshIcon = document.getElementById('refreshIcon');
  if (refreshIcon) refreshIcon.classList.add('animate-spin');

  if (APP_CONFIG.GAS_API_URL && !APP_CONFIG.GAS_API_URL.startsWith('YOUR_') && !APP_CONFIG.GAS_API_URL.includes('liff.line.me')) {
    try {
      const res = await fetch(`${APP_CONFIG.GAS_API_URL}?action=getTeamPerformance&period=${lbState.period}&param=${encodeURIComponent(lbState.param)}&groupId=${lbState.group}`);
      const data = await res.json();
      if (refreshIcon) refreshIcon.classList.remove('animate-spin');
      if (data && data.success) {
        lbState.cache[cacheKey] = data;
        lbState.currentData = data;
        renderLeaderboard();
        return;
      }
    } catch (e) {
      console.warn('API 讀取異常，改用 Mock 資料:', e);
    }
  }

  setTimeout(() => {
    if (refreshIcon) refreshIcon.classList.remove('animate-spin');
    loadMockLeaderboardData(cacheKey);
  }, 200);
}

function loadMockLeaderboardData(cacheKey) {
  const mockMembers = [
    { name: '王小美', group: 1, role: '組長', checkinDays: 6, bv: 650, totalMeetings: 6, meetings: { scheduled: 2, first: 2, ma: 1, show: 1, notes: '營養諮詢、彩妝體驗' }, newListCount: 12, newListNames: '張婷、許文、陳芳', trustBuilding: 18, followUp: 7, followUpNames: '關心小芳保養品、跟進阿文', samples: 4, tickets: 3, newCustomer: 2, repeatCustomer: 1, cashProfit: 1200, fbPostDays: 6, strangerChat: 18 },
    { name: '陳大明', group: 1, role: '組員', checkinDays: 5, bv: 320, totalMeetings: 5, meetings: { scheduled: 2, first: 2, ma: 1, show: 0, notes: 'OPC諮詢' }, newListCount: 8, newListNames: '李浩、黃強', trustBuilding: 12, followUp: 5, followUpNames: '阿浩腸胃改善', samples: 2, tickets: 2, newCustomer: 1, repeatCustomer: 0, cashProfit: 600, fbPostDays: 5, strangerChat: 15 },
    { name: '李佩珊', group: 2, role: '組長', checkinDays: 6, bv: 580, totalMeetings: 7, meetings: { scheduled: 3, first: 2, ma: 1, show: 1, notes: '減重評估、事業說明' }, newListCount: 15, newListNames: '朱琳、何偉、宋晴', trustBuilding: 20, followUp: 8, followUpNames: '佩玲減重紀錄', samples: 5, tickets: 4, newCustomer: 3, repeatCustomer: 2, cashProfit: 2500, fbPostDays: 6, strangerChat: 22 },
    { name: '張建志', group: 2, role: '組員', checkinDays: 4, bv: 210, totalMeetings: 3, meetings: { scheduled: 1, first: 1, ma: 1, show: 0, notes: '保養分享' }, newListCount: 6, newListNames: '林傑、高山', trustBuilding: 10, followUp: 4, followUpNames: '高大哥維他命', samples: 2, tickets: 1, newCustomer: 1, repeatCustomer: 1, cashProfit: 500, fbPostDays: 4, strangerChat: 12 },
    { name: '林雅婷', group: 3, role: '組長', checkinDays: 5, bv: 490, totalMeetings: 5, meetings: { scheduled: 2, first: 1, ma: 1, show: 1, notes: '健康生活評估' }, newListCount: 11, newListNames: '謝宏、羅琪', trustBuilding: 16, followUp: 6, followUpNames: '宏哥益生菌售後', samples: 3, tickets: 2, newCustomer: 2, repeatCustomer: 1, cashProfit: 1500, fbPostDays: 5, strangerChat: 17 },
    { name: '黃俊傑', group: 3, role: '組員', checkinDays: 5, bv: 180, totalMeetings: 4, meetings: { scheduled: 2, first: 1, ma: 1, show: 0, notes: '茶會會面' }, newListCount: 7, newListNames: '曾浩、董敏', trustBuilding: 11, followUp: 3, followUpNames: '敏姐防曬乳', samples: 2, tickets: 1, newCustomer: 0, repeatCustomer: 1, cashProfit: 400, fbPostDays: 5, strangerChat: 14 }
  ];

  const filtered = (lbState.group === 'all') 
    ? mockMembers.filter(m => Number(m.group) > 0) 
    : mockMembers.filter(m => m.group === Number(lbState.group));

  const totalBv = filtered.reduce((s, m) => s + m.bv, 0);
  const totalMeetings = filtered.reduce((s, m) => s + m.totalMeetings, 0);
  const totalNewList = filtered.reduce((s, m) => s + m.newListCount, 0);
  const active = filtered.filter(m => m.checkinDays > 0).length;

  const topBv = [...filtered].sort((a, b) => b.bv - a.bv).slice(0, 3);
  const topMeetings = [...filtered].sort((a, b) => b.totalMeetings - a.totalMeetings).slice(0, 3);
  const topNewList = [...filtered].sort((a, b) => b.newListCount - a.newListCount).slice(0, 3);

  const res = {
    success: true,
    period: lbState.period,
    periodLabel: lbState.period === 'week' ? '本週戰報 (9/26～10/2)' : (lbState.period === 'month' ? '10 月份戰報' : '2026.Q4 季總表'),
    groupId: lbState.group,
    availableWeeks: ['9/26～10/2', '9/19～9/25', '9/12～9/18'],
    teamSummary: {
      totalBv: totalBv,
      totalMeetings: totalMeetings,
      totalNewList: totalNewList,
      activeMembers: active,
      totalMembers: filtered.length,
      checkinRate: `${filtered.length > 0 ? Math.round(active / filtered.length * 100) : 0}%`
    },
    rankings: {
      topBv: topBv.map(m => ({ name: m.name, group: m.group, value: m.bv })),
      topMeetings: topMeetings.map(m => ({ name: m.name, group: m.group, value: m.totalMeetings })),
      topNewList: topNewList.map(m => ({ name: m.name, group: m.group, value: m.newListCount }))
    },
    members: filtered
  };

  lbState.cache[cacheKey] = res;
  lbState.currentData = res;
  renderLeaderboard();
}

function renderLeaderboard() {
  const data = lbState.currentData;
  if (!data) return;

  const elPeriod = document.getElementById('txtBoardPeriodLabel');
  const elTitle = document.getElementById('txtBoardGroupTitle');
  const elRate = document.getElementById('txtBoardCheckinRate');
  const elBv = document.getElementById('txtBoardTotalBv');
  const elMeet = document.getElementById('txtBoardTotalMeetings');
  const elList = document.getElementById('txtBoardTotalNewList');
  const elCount = document.getElementById('txtMemberCount');

  if (elPeriod) elPeriod.textContent = data.periodLabel || '本週戰報';
  if (elTitle) elTitle.textContent = (lbState.group === 'all') ? '全體隊伍戰力儀表板' : `第 ${lbState.group} 小組戰力儀表板`;
  if (elRate) elRate.textContent = `打卡率 ${data.teamSummary.checkinRate}`;
  if (elBv) elBv.textContent = (data.teamSummary.totalBv || 0).toLocaleString();
  if (elMeet) elMeet.textContent = data.teamSummary.totalMeetings || 0;
  if (elList) elList.textContent = data.teamSummary.totalNewList || 0;
  if (elCount) elCount.textContent = data.members ? data.members.length : 0;

  if (data.availableWeeks && data.availableWeeks.length > 0) {
    const selectWeek = document.getElementById('selectHistoryWeek');
    if (selectWeek) {
      const currentSelected = selectWeek.value;
      selectWeek.innerHTML = '<option value="current">-- 本週進行中 (即時累加) --</option>';
      data.availableWeeks.forEach(w => {
        const opt = document.createElement('option');
        opt.value = w;
        opt.textContent = `第 ${w} 週`;
        if (w === currentSelected) opt.selected = true;
        selectWeek.appendChild(opt);
      });
    }
  }

  renderPodium(data.rankings);
  renderLeaderboardMembers();
}

function renderPodium(rankings) {
  const container = document.getElementById('podiumContainer');
  if (!container) return;
  container.innerHTML = '';

  const topBv = (rankings && rankings.topBv && rankings.topBv[0]) || null;
  const topMeet = (rankings && rankings.topMeetings && rankings.topMeetings[0]) || null;
  const topList = (rankings && rankings.topNewList && rankings.topNewList[0]) || null;

  const podiumItems = [
    {
      badge: '🥇 BV 冠軍',
      icon: '💎',
      name: topBv ? topBv.name : '衝刺中',
      sub: topBv ? `${topBv.value} BV` : '尚未產生',
      bg: 'from-amber-50 to-rose-50 border-amber-200/80 text-rose-700'
    },
    {
      badge: '🏃‍♂️ 會面王',
      icon: '🤝',
      name: topMeet ? topMeet.name : '衝刺中',
      sub: topMeet ? `${topMeet.value} 場會面` : '尚未產生',
      bg: 'from-blue-50 to-indigo-50 border-blue-200/80 text-blue-700'
    },
    {
      badge: '🌟 名單王',
      icon: '📋',
      name: topList ? topList.name : '衝刺中',
      sub: topList ? `${topList.value} 位名單` : '尚未產生',
      bg: 'from-emerald-50 to-teal-50 border-emerald-200/80 text-emerald-700'
    }
  ];

  podiumItems.forEach(item => {
    const div = document.createElement('div');
    div.className = `p-2.5 rounded-2xl bg-gradient-to-b ${item.bg} border flex flex-col items-center text-center shadow-xs`;
    div.innerHTML = `
      <span class="text-[10px] font-black tracking-tight">${item.badge}</span>
      <span class="text-xl my-0.5">${item.icon}</span>
      <div class="font-extrabold text-xs text-slate-800 truncate w-full">${item.name}</div>
      <div class="text-[11px] font-bold mt-0.5">${item.sub}</div>
    `;
    container.appendChild(div);
  });
}

function renderLeaderboardMembers() {
  const container = document.getElementById('memberCardsList');
  if (!container) return;
  container.innerHTML = '';

  if (!lbState.currentData || !lbState.currentData.members || lbState.currentData.members.length === 0) {
    container.innerHTML = `
      <div class="text-center py-8 bg-white rounded-2xl border border-slate-200/80 text-slate-400 text-xs">
        <span class="text-2xl block mb-1">📭</span>
        該組或該區間尚無打卡紀錄
      </div>
    `;
    return;
  }

  const sorted = [...lbState.currentData.members].sort((a, b) => {
    if (lbState.sortBy === 'bv') return b.bv - a.bv;
    if (lbState.sortBy === 'meetings') return b.totalMeetings - a.totalMeetings;
    if (lbState.sortBy === 'newList') return b.newListCount - a.newListCount;
    if (lbState.sortBy === 'checkin') return b.checkinDays - a.checkinDays;
    if (lbState.sortBy === 'group') return a.group - b.group;
    return 0;
  });

  sorted.forEach((m, idx) => {
    const card = document.createElement('div');
    card.className = 'bg-white rounded-2xl p-3.5 shadow-sm border border-slate-200/80 space-y-2.5 transition';

    const roleBadge = m.role === '組長' 
      ? '<span class="text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded-md font-bold">組長</span>'
      : '<span class="text-[10px] px-1.5 py-0.5 bg-slate-100 text-slate-600 rounded-md">組員</span>';

    const rankBadge = idx < 3 && lbState.sortBy === 'bv' && m.bv > 0
      ? `<span class="w-5 h-5 flex items-center justify-center rounded-full text-xs font-black ${idx === 0 ? 'bg-amber-400 text-white' : idx === 1 ? 'bg-slate-300 text-slate-700' : 'bg-amber-600 text-white'}">${idx + 1}</span>`
      : `<span class="text-xs text-slate-400 font-bold w-5 text-center">${idx + 1}</span>`;

    card.innerHTML = `
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2">
          ${rankBadge}
          <span class="text-sm font-bold text-slate-800">${m.name}</span>
          ${roleBadge}
          <span class="text-[11px] text-slate-400 font-medium">第 ${m.group} 組</span>
        </div>
        <span class="text-[11px] font-bold ${m.checkinDays > 0 ? 'text-blue-600 bg-blue-50' : 'text-slate-400 bg-slate-100'} px-2 py-0.5 rounded-full">
          打卡 ${m.checkinDays} 天
        </span>
      </div>

      <div class="grid grid-cols-3 gap-2 text-center">
        <div class="bg-rose-50/80 border border-rose-100 rounded-xl py-1.5 px-1">
          <span class="text-[10px] text-rose-500 font-medium block">產生業績</span>
          <span class="text-xs font-black text-rose-700">${m.bv} <span class="text-[10px] font-normal">BV</span></span>
        </div>
        <div class="bg-amber-50/80 border border-amber-100 rounded-xl py-1.5 px-1">
          <span class="text-[10px] text-amber-600 font-medium block">會面行動</span>
          <span class="text-xs font-black text-amber-800">${m.totalMeetings} <span class="text-[10px] font-normal">場</span></span>
        </div>
        <div class="bg-emerald-50/80 border border-emerald-100 rounded-xl py-1.5 px-1">
          <span class="text-[10px] text-emerald-600 font-medium block">開拓名單</span>
          <span class="text-xs font-black text-emerald-800">${m.newListCount} <span class="text-[10px] font-normal">位</span></span>
        </div>
      </div>

      <button type="button" class="btn-toggle-detail w-full pt-1 text-[11px] text-slate-400 hover:text-blue-600 font-semibold flex items-center justify-center gap-1 transition">
        <span>詳細指標明細</span>
        <span class="arrow-icon transition-transform">▾</span>
      </button>

      <div class="detail-content hidden pt-2.5 border-t border-slate-100 space-y-2 text-xs text-slate-600">
        <div class="bg-slate-50 p-2 rounded-xl">
          <span class="font-bold text-blue-600">01 按表操課：</span>
          <span>FB 貼文限動 ${m.fbPostDays} 天 ｜ 陌生互動 ${m.strangerChat} 則</span>
        </div>

        <div class="bg-slate-50 p-2 rounded-xl">
          <span class="font-bold text-emerald-600">02 拓展人脈：</span>
          <span>新增名單 ${m.newListCount} 位</span>
          ${m.newListNames ? `<div class="text-[11px] text-slate-400 mt-0.5 truncate">名單人選：${m.newListNames}</div>` : ''}
        </div>

        <div class="bg-slate-50 p-2 rounded-xl">
          <span class="font-bold text-purple-600">03 關係經營：</span>
          <span>培養信任 ${m.trustBuilding} 次 ｜ 跟進 ${m.followUp} 次</span>
          ${m.followUpNames ? `<div class="text-[11px] text-slate-400 mt-0.5 truncate">重點對象：${m.followUpNames}</div>` : ''}
        </div>

        <div class="bg-slate-50 p-2 rounded-xl">
          <span class="font-bold text-amber-600">04 會面行動：</span>
          <span>排定 ${m.meetings.scheduled} ｜ 一訪 ${m.meetings.first} ｜ 美安 ${m.meetings.ma} ｜ SHOW ${m.meetings.show}</span>
          ${m.meetings.notes ? `<div class="text-[11px] text-slate-400 mt-0.5 truncate">排約細節：${m.meetings.notes}</div>` : ''}
        </div>

        <div class="bg-slate-50 p-2 rounded-xl">
          <span class="font-bold text-rose-600">05 美安業績：</span>
          <span>送試用包 ${m.samples} ｜ 賣票 ${m.tickets} ｜ 新顧客 ${m.newCustomer} ｜ 回購 ${m.repeatCustomer}</span>
        </div>
      </div>
    `;

    const toggleBtn = card.querySelector('.btn-toggle-detail');
    const detailDiv = card.querySelector('.detail-content');
    const arrowIcon = card.querySelector('.arrow-icon');
    toggleBtn.addEventListener('click', () => {
      const isHidden = detailDiv.classList.contains('hidden');
      if (isHidden) {
        detailDiv.classList.remove('hidden');
        arrowIcon.style.transform = 'rotate(180deg)';
        toggleBtn.querySelector('span:first-child').textContent = '收起指標明細';
      } else {
        detailDiv.classList.add('hidden');
        arrowIcon.style.transform = 'rotate(0deg)';
        toggleBtn.querySelector('span:first-child').textContent = '詳細指標明細';
      }
    });

    container.appendChild(card);
  });
}

/**
 * 處理表單提交
 */
async function handleSubmit() {
  if (!state.userName) {
    alert('尚未綁定身分，請重新整理頁面');
    return;
  }

  const checkinDate = document.getElementById('checkinDate').value;
  const bvInput = parseInt(document.getElementById('input_bv').value, 10) || 0;
  const newListNames = document.getElementById('input_newListNames').value.trim();
  const followUpNames = document.getElementById('input_followUpNames').value.trim();
  const meetingNotes = document.getElementById('input_meetingNotes').value.trim();

  const payload = {
    lineUid: state.lineUid,
    name: state.userName,
    group: state.group,
    date: checkinDate,
    fbPost: state.fbPost,
    strangerChat: state.counters.strangerChat,
    newListCount: state.counters.newListCount,
    newListNames: newListNames,
    trustBuilding: state.counters.trustBuilding,
    followUp: state.counters.followUp,
    followUpNames: followUpNames,
    meetingScheduled: state.counters.meetingScheduled,
    meetingFirst: state.counters.meetingFirst,
    meetingMa: state.counters.meetingMa,
    meetingShow: state.counters.meetingShow,
    meetingNotes: meetingNotes,
    samples: state.counters.samples,
    bv: bvInput,
    tickets: state.counters.tickets,
    newCustomer: state.counters.newCustomer,
    repeatCustomer: state.counters.repeatCustomer,
    cashProfit: 0,
    sponsor: 0
  };

  showLoading(true);
  try {
    const res = await fetch(APP_CONFIG.GAS_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({
        action: 'submitDaily',
        payload: payload
      })
    });
    const result = await res.json();
    if (result.success) {
      alert(result.message || '打卡成功！戰績已推播至小組群與大群！');
      if (typeof liff !== 'undefined' && liff.isInClient()) {
        liff.closeWindow();
      }
    } else {
      alert(result.message || '送出失敗，請重試');
    }
  } catch (e) {
    console.error('送出打卡失敗:', e);
    alert('連線失敗，請檢查網路後再試');
  } finally {
    showLoading(false);
  }
}

/**
 * 取得並展示 AI 個人本週行動總結
 */
async function handleWeeklySummary() {
  const modal = document.getElementById('summaryModal');
  const content = document.getElementById('summaryContent');
  modal.classList.remove('hidden');
  content.textContent = 'Gemini AI 正在為您彙整本週日常紀錄與行動亮點，請稍候約 3-5 秒...';

  try {
    const res = await fetch(`${APP_CONFIG.GAS_API_URL}?action=getPersonalSummary&lineUid=${state.lineUid}`);
    const data = await res.json();
    if (data.success && data.summary) {
      content.textContent = data.summary;
    } else {
      content.textContent = data.message || '暫無本週紀錄或尚未生成';
    }
  } catch (e) {
    content.textContent = '取得總結失敗，請稍後重試';
  }
}

function showLoading(show) {
  const overlay = document.getElementById('loadingOverlay');
  if (show) {
    overlay.classList.remove('hidden');
  } else {
    overlay.classList.add('hidden');
  }
}
