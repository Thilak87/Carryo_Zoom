/**
 * Carryo Zoom Chat & Meet - Main Application Orchestrator
 */

const AppState = {
  currentUser: null,
  users: [],
  channels: [],
  currentChannel: null,
  currentDMUser: null,
  activeTab: 'chat', // 'chat' | 'meeting' | 'whiteboard' | 'notes'
  replyingTo: null,
  socket: null
};

// Web Audio API Sound Synthesizer (Zero asset download dependencies)
const SoundEffects = {
  ctx: null,
  init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
  },
  playMessageChime() {
    try {
      this.init();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume();
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, this.ctx.currentTime); // D5
      osc.frequency.exponentialRampToValueAtTime(880, this.ctx.currentTime + 0.15); // A5
      gain.gain.setValueAtTime(0.12, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + 0.36);
    } catch (e) {
      console.warn('Audio chime failed:', e);
    }
  },
  playJoinSound() {
    try {
      this.init();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume();
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(440, this.ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(659.25, this.ctx.currentTime + 0.2);
      gain.gain.setValueAtTime(0.15, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.4);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + 0.41);
    } catch (e) {}
  },
  playHandRaiseChime() {
    try {
      this.init();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume();
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(784, this.ctx.currentTime);
      osc.frequency.setValueAtTime(1046.5, this.ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.2, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.3);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + 0.32);
    } catch (e) {}
  }
};

let deferredPrompt = null;

document.addEventListener('DOMContentLoaded', async () => {
  // 1. Initialize Socket.IO connection
  AppState.socket = io({ transports: ['websocket', 'polling'] });
  
  // 2. Fetch Initial User, Channels, Users list
  await initSession();
  
  // 3. Setup Navigation & UI Listeners
  setupNavigation();
  setupMobileNavigation();
  setupModals();
  setupGlobalSearch();
  setupPWA();
  
  // 4. Initialize Modules
  if (window.ChatModule) ChatModule.init();
  if (window.MeetingModule) MeetingModule.init();
  if (window.WhiteboardModule) WhiteboardModule.init();
  if (window.NotesModule) NotesModule.init();

  // Check URL hash for direct meeting join (#meeting/123-456-789)
  checkUrlHashForMeeting();
});

async function initSession() {
  try {
    // Current user
    const userRes = await fetch('/api/users/current');
    AppState.currentUser = await userRes.json();
    renderCurrentUserPill();
    
    // Announce user online via Socket
    AppState.socket.emit('user_online', {
      user_id: AppState.currentUser.id,
      status: AppState.currentUser.status
    });

    // All users list (for DMs)
    await loadUsers();

    // Channels list
    await loadChannels();

    // Default select first channel
    if (AppState.channels.length > 0) {
      selectChannel(AppState.channels[0].id);
    }
  } catch (err) {
    console.error('Session initialization error:', err);
  }
}

async function loadUsers() {
  try {
    const res = await fetch('/api/users');
    AppState.users = await res.json();
    renderDirectMessagesList();
    renderUserSwitcherList();
  } catch (err) {
    console.error('Failed to load users:', err);
  }
}

async function loadChannels() {
  try {
    const res = await fetch('/api/channels');
    AppState.channels = await res.json();
    renderChannelsList();
  } catch (err) {
    console.error('Failed to load channels:', err);
  }
}

function renderCurrentUserPill() {
  const u = AppState.currentUser;
  if (!u) return;
  const pill = document.getElementById('currentUserPill');
  if (pill) {
    pill.innerHTML = `
      <div class="user-avatar" style="background-color: ${u.avatar_color || '#0E71EB'};">
        ${getInitials(u.display_name)}
        <div class="status-dot ${u.status || 'online'}"></div>
      </div>
      <div class="user-info-text">${escapeHtml(u.display_name)}</div>
    `;
  }
}

function renderChannelsList() {
  const listEl = document.getElementById('channelsList');
  if (!listEl) return;
  listEl.innerHTML = AppState.channels.map(ch => {
    const isActive = AppState.currentChannel && AppState.currentChannel.id === ch.id;
    return `
      <li class="channel-item ${isActive ? 'active' : ''}" onclick="selectChannel(${ch.id})">
        <div class="channel-title">
          <span>${ch.is_private ? '🔒' : '#'}</span>
          <span>${escapeHtml(ch.name)}</span>
        </div>
      </li>
    `;
  }).join('');
}

function renderDirectMessagesList() {
  const listEl = document.getElementById('dmList');
  if (!listEl) return;
  
  const otherUsers = AppState.users.filter(u => u.id !== AppState.currentUser.id);
  listEl.innerHTML = otherUsers.map(u => {
    const isActive = AppState.currentDMUser && AppState.currentDMUser.id === u.id;
    return `
      <li class="dm-item ${isActive ? 'active' : ''}" onclick="selectDMUser(${u.id})">
        <div class="dm-user-info">
          <div class="user-avatar" style="background-color: ${u.avatar_color || '#0E71EB'};">
            ${getInitials(u.display_name)}
            <div class="status-dot ${u.status || 'offline'}"></div>
          </div>
          <span>${escapeHtml(u.display_name)}</span>
        </div>
      </li>
    `;
  }).join('');
}

function renderUserSwitcherList() {
  const listEl = document.getElementById('userSwitcherList');
  if (!listEl) return;
  
  listEl.innerHTML = AppState.users.map(u => {
    const isCurrent = AppState.currentUser && AppState.currentUser.id === u.id;
    return `
      <div class="user-switch-card ${isCurrent ? 'active' : ''}" onclick="switchUserAccount(${u.id})">
        <div style="display:flex; align-items:center; gap:10px;">
          <div class="user-avatar" style="background-color: ${u.avatar_color};">
            ${getInitials(u.display_name)}
            <div class="status-dot ${u.status}"></div>
          </div>
          <div>
            <div style="font-weight:600; font-size:0.9rem;">${escapeHtml(u.display_name)} ${isCurrent ? '<span style="color:var(--accent-blue);">(Active)</span>' : ''}</div>
            <div style="font-size:0.75rem; color:var(--text-dim);">${escapeHtml(u.custom_status || u.email || '')}</div>
          </div>
        </div>
        <div>${isCurrent ? '✓' : 'Switch'}</div>
      </div>
    `;
  }).join('');
}

async function switchUserAccount(userId) {
  try {
    const res = await fetch('/api/users/current', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: userId })
    });
    AppState.currentUser = await res.json();
    closeAllModals();
    renderCurrentUserPill();
    renderUserSwitcherList();
    renderDirectMessagesList();
    
    // Notify socket
    AppState.socket.emit('user_online', {
      user_id: AppState.currentUser.id,
      status: AppState.currentUser.status
    });
    
    // Refresh conversation
    if (AppState.currentChannel) {
      selectChannel(AppState.currentChannel.id);
    }
  } catch (err) {
    console.error('Failed to switch user:', err);
  }
}

function selectChannel(channelId) {
  AppState.currentDMUser = null;
  AppState.currentChannel = AppState.channels.find(c => c.id === channelId) || null;
  renderChannelsList();
  renderDirectMessagesList();
  document.body.classList.add('in-conversation');
  switchTab('chat');
  
  if (window.ChatModule) {
    ChatModule.loadChannelConversation(channelId);
  }
}

function selectDMUser(userId) {
  AppState.currentChannel = null;
  AppState.currentDMUser = AppState.users.find(u => u.id === userId) || null;
  renderChannelsList();
  renderDirectMessagesList();
  document.body.classList.add('in-conversation');
  switchTab('chat');
  
  if (window.ChatModule) {
    ChatModule.loadDMConversation(userId);
  }
}

function exitConversation() {
  document.body.classList.remove('in-conversation');
}

function switchTab(tabName) {
  AppState.activeTab = tabName;
  document.querySelectorAll('.dock-item').forEach(el => {
    el.classList.toggle('active', el.dataset.tab === tabName);
  });

  // Mobile bottom nav active state
  document.querySelectorAll('.mobile-nav-item').forEach(el => {
    el.classList.toggle('active', el.dataset.mobileTab === tabName);
  });
  
  const chatView = document.getElementById('chatView');
  const whiteboardView = document.getElementById('whiteboardView');
  const notesView = document.getElementById('notesView');
  const meetingScreen = document.getElementById('meetingScreen');
  
  if (chatView) chatView.style.display = (tabName === 'chat') ? 'flex' : 'none';
  if (whiteboardView) whiteboardView.style.display = (tabName === 'whiteboard') ? 'flex' : 'none';
  if (notesView) notesView.style.display = (tabName === 'notes') ? 'flex' : 'none';
  
  if (tabName === 'whiteboard' && window.WhiteboardModule) {
    WhiteboardModule.resizeCanvas();
  }
}

function setupMobileNavigation() {
  // Mobile Back button in chat header
  const backBtn = document.getElementById('btnMobileBack');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      exitConversation();
    });
  }

  // Mobile Bottom Navigation Tabs
  document.querySelectorAll('.mobile-nav-item').forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      const tab = item.dataset.mobileTab;
      if (tab === 'chat') {
        if (AppState.activeTab === 'chat' && document.body.classList.contains('in-conversation')) {
          exitConversation();
        } else {
          switchTab('chat');
        }
      } else if (tab === 'meeting') {
        openJoinMeetingModal();
      } else if (tab === 'whiteboard') {
        exitConversation();
        switchTab('whiteboard');
      } else if (tab === 'notes') {
        exitConversation();
        switchTab('notes');
      } else if (tab === 'more') {
        openModal('userSwitcherModal');
      }
    });
  });

  // Mobile quick action pills inside channels view
  const btnMobNewMeeting = document.getElementById('mobBtnNewMeeting');
  if (btnMobNewMeeting) {
    btnMobNewMeeting.addEventListener('click', () => {
      if (window.MeetingModule) MeetingModule.startInstantMeeting();
    });
  }

  const btnMobJoinMeeting = document.getElementById('mobBtnJoinMeeting');
  if (btnMobJoinMeeting) {
    btnMobJoinMeeting.addEventListener('click', () => {
      openJoinMeetingModal();
    });
  }

  const btnMobWhiteboard = document.getElementById('mobBtnWhiteboard');
  if (btnMobWhiteboard) {
    btnMobWhiteboard.addEventListener('click', () => {
      switchTab('whiteboard');
    });
  }
}

function setupPWA() {
  // Listen for native install prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    const banner = document.getElementById('mobileInstallBanner');
    if (banner) banner.classList.add('show');
  });

  const btnInstall = document.getElementById('btnInstallApp');
  if (btnInstall) {
    btnInstall.addEventListener('click', async () => {
      if (!deferredPrompt) {
        alert('To install on iOS: tap the Share button in Safari, then tap "Add to Home Screen". On Android: tap Chrome menu (⋮), then "Install App" or "Add to Home screen".');
        return;
      }
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      deferredPrompt = null;
      const banner = document.getElementById('mobileInstallBanner');
      if (banner) banner.classList.remove('show');
    });
  }

  const btnDismiss = document.getElementById('btnDismissInstall');
  if (btnDismiss) {
    btnDismiss.addEventListener('click', () => {
      const banner = document.getElementById('mobileInstallBanner');
      if (banner) banner.classList.remove('show');
    });
  }

  // Register Service Worker
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/static/service-worker.js').catch((err) => {
        console.warn('SW registration failed:', err);
      });
    });
  }
}

function setupNavigation() {
  document.querySelectorAll('.dock-item').forEach(el => {
    el.addEventListener('click', () => {
      const tab = el.dataset.tab;
      if (tab === 'meeting') {
        openJoinMeetingModal();
      } else {
        switchTab(tab);
      }
    });
  });

  // Top header action buttons
  const btnNewMeeting = document.getElementById('btnNewMeeting');
  if (btnNewMeeting) {
    btnNewMeeting.addEventListener('click', () => {
      if (window.MeetingModule) MeetingModule.startInstantMeeting();
    });
  }

  const btnJoinMeeting = document.getElementById('btnJoinMeeting');
  if (btnJoinMeeting) {
    btnJoinMeeting.addEventListener('click', () => {
      openJoinMeetingModal();
    });
  }

  const btnCurrentUser = document.getElementById('currentUserPill');
  if (btnCurrentUser) {
    btnCurrentUser.addEventListener('click', () => {
      openModal('userSwitcherModal');
    });
  }
}

function setupModals() {
  // Modal close buttons
  document.querySelectorAll('.modal-close-btn, .btn-modal-cancel').forEach(btn => {
    btn.addEventListener('click', () => closeAllModals());
  });

  // Backdrop click closes modal
  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeAllModals();
    });
  });

  // Create Channel Form
  const formChannel = document.getElementById('createChannelForm');
  if (formChannel) {
    formChannel.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('newChannelName').value.trim();
      const topic = document.getElementById('newChannelTopic').value.trim();
      const isPrivate = document.getElementById('newChannelPrivate').checked;
      
      if (!name) return;
      try {
        const res = await fetch('/api/channels', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, topic, is_private: isPrivate })
        });
        const created = await res.json();
        if (res.ok) {
          AppState.channels.push(created);
          closeAllModals();
          renderChannelsList();
          selectChannel(created.id);
        } else {
          alert(created.error || 'Failed to create channel');
        }
      } catch (err) {
        console.error(err);
      }
    });
  }

  // Join Meeting Form
  const formJoin = document.getElementById('joinMeetingForm');
  if (formJoin) {
    formJoin.addEventListener('submit', (e) => {
      e.preventDefault();
      const code = document.getElementById('joinMeetingCode').value.trim();
      if (!code) return;
      closeAllModals();
      if (window.MeetingModule) {
        MeetingModule.joinMeeting(code);
      }
    });
  }

  // Create Custom User Form
  const formNewUser = document.getElementById('registerUserForm');
  if (formNewUser) {
    formNewUser.addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = document.getElementById('regUsername').value.trim();
      const displayName = document.getElementById('regDisplayName').value.trim();
      if (!username || !displayName) return;

      try {
        const res = await fetch('/api/users/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, display_name: displayName })
        });
        const data = await res.json();
        if (res.ok) {
          AppState.users.push(data);
          AppState.currentUser = data;
          closeAllModals();
          renderCurrentUserPill();
          renderUserSwitcherList();
          renderDirectMessagesList();
        } else {
          alert(data.error || 'Could not register user');
        }
      } catch (e) {
        console.error(e);
      }
    });
  }
}

function openModal(modalId) {
  const m = document.getElementById(modalId);
  if (m) m.classList.add('show');
}

function closeAllModals() {
  document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('show'));
}

function openJoinMeetingModal() {
  openModal('joinMeetingModal');
  const inp = document.getElementById('joinMeetingCode');
  if (inp) {
    inp.value = '';
    setTimeout(() => inp.focus(), 100);
  }
}

function openCreateChannelModal() {
  openModal('createChannelModal');
  const inp = document.getElementById('newChannelName');
  if (inp) {
    inp.value = '';
    setTimeout(() => inp.focus(), 100);
  }
}

function setupGlobalSearch() {
  const searchInput = document.getElementById('globalSearchInput');
  if (!searchInput) return;

  let timeout = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(timeout);
    timeout = setTimeout(async () => {
      const q = searchInput.value.trim();
      if (!q) return;
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
        const results = await res.json();
        console.log('Search matches found:', results.length);
      } catch (err) {}
    }, 300);
  });
}

function checkUrlHashForMeeting() {
  const hash = window.location.hash;
  if (hash.startsWith('#meeting/')) {
    const code = hash.replace('#meeting/', '').trim();
    if (code && window.MeetingModule) {
      setTimeout(() => MeetingModule.joinMeeting(code), 600);
    }
  }
}

// Helpers
function getInitials(name) {
  if (!name) return 'U';
  const parts = name.trim().split(' ');
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}
