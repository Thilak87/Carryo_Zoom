/**
 * Carryo Zoom Meeting - Video, Audio, Screen Share & WebRTC Signaling Module
 */

const MeetingModule = {
  currentMeetingCode: null,
  localStream: null,
  localScreenStream: null,
  peerConnections: {}, // peer_id -> RTCPeerConnection
  isAudioMuted: false,
  isVideoStopped: false,
  isScreenSharing: false,
  isHandRaised: false,
  currentFacingMode: 'user', // 'user' | 'environment'
  participants: {}, // peer_id -> participant info
  activeDrawerTab: null, // 'chat' | 'participants' | null

  // Standard Google STUN servers for WebRTC NAT traversal
  rtcConfig: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' }
    ]
  },

  init() {
    this.setupMeetingSocketEvents();
    this.setupDockControls();
  },

  setupMeetingSocketEvents() {
    const socket = AppState.socket;

    socket.on('existing_participants', async (data) => {
      // Connect to existing peers in meeting
      for (const peer of data.participants) {
        this.addParticipantToUI(peer);
        await this.initiatePeerConnection(peer.peer_id, true); // Create offer
      }
    });

    socket.on('participant_joined', (data) => {
      const p = data.participant;
      this.addParticipantToUI(p);
      SoundEffects.playJoinSound();
    });

    socket.on('participant_left', (data) => {
      this.removeParticipantFromUI(data.peer_id);
    });

    socket.on('webrtc_signal', async (data) => {
      await this.handleRemoteSignal(data.sender_peer_id, data.signal);
    });

    socket.on('new_meeting_chat_message', (msg) => {
      this.appendMeetingChatMessage(msg);
    });

    socket.on('participant_hand_status', (data) => {
      this.updateParticipantHandStatus(data.peer_id, data.hand_raised);
      if (data.hand_raised) {
        SoundEffects.playHandRaiseChime();
      }
    });

    socket.on('floating_reaction', (data) => {
      this.displayFloatingReaction(data.emoji);
    });

    socket.on('force_mute_by_host', () => {
      this.muteAudio(true);
      alert('You have been muted by the meeting host.');
    });
  },

  async startInstantMeeting(channelId = null, title = 'Carryo Zoom Meeting') {
    try {
      const res = await fetch('/api/meetings/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel_id: channelId,
          title: title
        })
      });
      const meeting = await res.json();
      if (res.ok) {
        this.joinMeeting(meeting.meeting_code);
      }
    } catch (e) {
      console.error(e);
    }
  },

  async joinMeeting(meetingCode) {
    this.currentMeetingCode = meetingCode;
    window.location.hash = `#meeting/${meetingCode}`;

    // Show meeting UI
    const meetingScreen = document.getElementById('meetingScreen');
    if (meetingScreen) meetingScreen.classList.add('active');

    document.getElementById('meetingIdBadge').textContent = `ID: ${meetingCode}`;

    // Acquire User Media (Camera & Mic)
    await this.setupLocalMedia();

    // Announce to SocketIO meeting room
    AppState.socket.emit('join_meeting', {
      meeting_code: meetingCode,
      user_id: AppState.currentUser.id,
      display_name: AppState.currentUser.display_name,
      avatar_color: AppState.currentUser.avatar_color
    });

    // Update status to 'In a Meeting'
    AppState.socket.emit('user_online', {
      user_id: AppState.currentUser.id,
      status: 'busy'
    });

    SoundEffects.playJoinSound();
  },

  async setupLocalMedia() {
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: true
      });
    } catch (e) {
      console.warn('Camera/Mic permission denied or not available, using simulation audio/video track:', e);
      // Fallback: create silent audio / empty canvas stream
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#181b22';
      ctx.fillRect(0, 0, 640, 360);
      this.localStream = canvas.captureStream(10);
    }

    // Attach local stream to my tile
    const myVideo = document.getElementById('localVideoElement');
    if (myVideo && this.localStream) {
      myVideo.srcObject = this.localStream;
      myVideo.muted = true; // Mute local playback to prevent echo
    }

    const myNameTag = document.getElementById('localVideoNameTag');
    if (myNameTag) {
      myNameTag.textContent = `${AppState.currentUser.display_name} (You)`;
    }
  },

  async initiatePeerConnection(peerId, isInitiator) {
    const pc = new RTCPeerConnection(this.rtcConfig);
    this.peerConnections[peerId] = pc;

    // Add local tracks to peer connection
    if (this.localStream) {
      this.localStream.getTracks().forEach(track => {
        pc.addTrack(track, this.localStream);
      });
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        AppState.socket.emit('webrtc_signal', {
          target_peer_id: peerId,
          signal: { type: 'candidate', candidate: event.candidate }
        });
      }
    };

    pc.ontrack = (event) => {
      const remoteVideo = document.getElementById(`video-${peerId}`);
      if (remoteVideo && event.streams[0]) {
        remoteVideo.srcObject = event.streams[0];
        const fallback = document.getElementById(`fallback-${peerId}`);
        if (fallback) fallback.style.display = 'none';
      }
    };

    if (isInitiator) {
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        AppState.socket.emit('webrtc_signal', {
          target_peer_id: peerId,
          signal: { type: 'offer', sdp: pc.localDescription }
        });
      } catch (err) {
        console.error('Error creating offer:', err);
      }
    }

    return pc;
  },

  async handleRemoteSignal(senderPeerId, signal) {
    let pc = this.peerConnections[senderPeerId];
    if (!pc) {
      pc = await this.initiatePeerConnection(senderPeerId, false);
    }

    if (signal.type === 'offer') {
      await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      AppState.socket.emit('webrtc_signal', {
        target_peer_id: senderPeerId,
        signal: { type: 'answer', sdp: pc.localDescription }
      });
    } else if (signal.type === 'answer') {
      await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
    } else if (signal.type === 'candidate' && signal.candidate) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
      } catch (e) {
        console.error('ICE candidate error:', e);
      }
    }
  },

  addParticipantToUI(p) {
    this.participants[p.peer_id] = p;
    const grid = document.getElementById('videoGrid');
    if (!grid) return;

    if (document.getElementById(`tile-${p.peer_id}`)) return;

    const tile = document.createElement('div');
    tile.className = 'video-tile';
    tile.id = `tile-${p.peer_id}`;
    tile.innerHTML = `
      <video id="video-${p.peer_id}" class="video-element" autoplay playsinline></video>
      <div id="fallback-${p.peer_id}" class="video-avatar-fallback">
        <div class="fallback-avatar" style="background-color: ${p.avatar_color || '#0E71EB'};">
          ${getInitials(p.display_name)}
        </div>
        <div style="font-size:0.9rem; font-weight:600; color:var(--text-muted);">${escapeHtml(p.display_name)}</div>
      </div>
      <div id="hand-${p.peer_id}" class="hand-raised-badge" style="display:none;">✋</div>
      <div class="video-tile-name-tag">
        <span>${escapeHtml(p.display_name)}</span>
      </div>
    `;
    grid.appendChild(tile);
    this.renderParticipantsListDrawer();
  },

  removeParticipantFromUI(peerId) {
    if (this.peerConnections[peerId]) {
      this.peerConnections[peerId].close();
      del this.peerConnections[peerId];
    }
    delete this.participants[peerId];

    const tile = document.getElementById(`tile-${peerId}`);
    if (tile) tile.remove();
    this.renderParticipantsListDrawer();
  },

  updateParticipantHandStatus(peerId, isRaised) {
    const handBadge = document.getElementById(`hand-${peerId}`);
    if (handBadge) {
      handBadge.style.display = isRaised ? 'flex' : 'none';
    }
  },

  displayFloatingReaction(emoji) {
    const container = document.getElementById('floatingReactionsContainer');
    if (!container) return;

    const el = document.createElement('div');
    el.className = 'floating-reaction-item';
    el.textContent = emoji;
    el.style.left = `${Math.floor(Math.random() * 60) + 20}%`;
    container.appendChild(el);

    setTimeout(() => el.remove(), 2800);
  },

  setupDockControls() {
    // 1. Audio Mute
    const btnAudio = document.getElementById('btnMuteAudio');
    if (btnAudio) {
      btnAudio.addEventListener('click', () => {
        this.muteAudio(!this.isAudioMuted);
      });
    }

    // 2. Video Camera Toggle
    const btnVideo = document.getElementById('btnStopVideo');
    if (btnVideo) {
      btnVideo.addEventListener('click', () => {
        this.stopVideo(!this.isVideoStopped);
      });
    }

    // Mobile Camera Flip (Front / Back camera)
    const btnFlip = document.getElementById('btnFlipCamera');
    if (btnFlip) {
      btnFlip.addEventListener('click', () => {
        this.flipCamera();
      });
    }

    // 3. Screen Sharing Toggle
    const btnShare = document.getElementById('btnShareScreen');
    if (btnShare) {
      btnShare.addEventListener('click', () => {
        this.toggleScreenShare();
      });
    }

    // 4. Raise Hand
    const btnHand = document.getElementById('btnRaiseHand');
    if (btnHand) {
      btnHand.addEventListener('click', () => {
        this.toggleHandRaise();
      });
    }

    // 5. In-Meeting Chat Drawer Toggle
    const btnMeetingChat = document.getElementById('btnMeetingChatToggle');
    if (btnMeetingChat) {
      btnMeetingChat.addEventListener('click', () => {
        this.toggleSideDrawer('chat');
      });
    }

    // 6. In-Meeting Participants Drawer Toggle
    const btnParticipants = document.getElementById('btnMeetingParticipantsToggle');
    if (btnParticipants) {
      btnParticipants.addEventListener('click', () => {
        this.toggleSideDrawer('participants');
      });
    }

    // 7. Floating Reactions Popover Toggle
    const btnReactions = document.getElementById('btnMeetingReactionsToggle');
    const popover = document.getElementById('meetingReactionsPopover');
    if (btnReactions && popover) {
      btnReactions.addEventListener('click', (e) => {
        e.stopPropagation();
        popover.classList.toggle('show');
      });
      document.addEventListener('click', () => popover.classList.remove('show'));
    }

    // 8. Send Floating Reaction
    document.querySelectorAll('.pop-reaction-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const emoji = btn.dataset.emoji;
        AppState.socket.emit('send_meeting_reaction', {
          meeting_code: this.currentMeetingCode,
          emoji: emoji,
          sender_name: AppState.currentUser.display_name
        });
        this.displayFloatingReaction(emoji);
      });
    });

    // 9. Leave Meeting
    const btnLeave = document.getElementById('btnEndMeeting');
    if (btnLeave) {
      btnLeave.addEventListener('click', () => {
        this.leaveMeeting();
      });
    }

    // 10. QR Code / Invite Button
    const btnInvite = document.getElementById('btnMeetingInvite');
    if (btnInvite) {
      btnInvite.addEventListener('click', () => {
        this.showInviteModal();
      });
    }

    // In-meeting chat send form
    const formMeetingChat = document.getElementById('meetingChatForm');
    if (formMeetingChat) {
      formMeetingChat.addEventListener('submit', (e) => {
        e.preventDefault();
        const inp = document.getElementById('meetingChatInput');
        const text = inp ? inp.value.trim() : '';
        if (!text) return;

        AppState.socket.emit('meeting_chat_message', {
          meeting_code: this.currentMeetingCode,
          message: text,
          sender_name: AppState.currentUser.display_name
        });
        inp.value = '';
      });
    }
  },

  muteAudio(mute) {
    this.isAudioMuted = mute;
    if (this.localStream) {
      this.localStream.getAudioTracks().forEach(t => t.enabled = !mute);
    }
    const btn = document.getElementById('btnMuteAudio');
    const label = document.getElementById('muteAudioLabel');
    const icon = document.getElementById('muteAudioIcon');
    if (btn && label && icon) {
      if (mute) {
        btn.classList.add('danger');
        label.textContent = 'Unmute';
        icon.innerHTML = `<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><line x1="1" y1="1" x2="23" y2="23"/>`;
      } else {
        btn.classList.remove('danger');
        label.textContent = 'Mute';
        icon.innerHTML = `<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>`;
      }
    }
  },

  stopVideo(stop) {
    this.isVideoStopped = stop;
    if (this.localStream) {
      this.localStream.getVideoTracks().forEach(t => t.enabled = !stop);
    }
    const fallback = document.getElementById('localVideoFallback');
    if (fallback) fallback.style.display = stop ? 'flex' : 'none';

    const btn = document.getElementById('btnStopVideo');
    const label = document.getElementById('stopVideoLabel');
    if (btn && label) {
      if (stop) {
        btn.classList.add('danger');
        label.textContent = 'Start Video';
      } else {
        btn.classList.remove('danger');
        label.textContent = 'Stop Video';
      }
    }
  },

  async flipCamera() {
    if (this.isVideoStopped || !this.localStream) return;
    this.currentFacingMode = (this.currentFacingMode === 'user') ? 'environment' : 'user';
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: this.currentFacingMode } },
        audio: false
      });
      const newVideoTrack = newStream.getVideoTracks()[0];
      
      const oldVideoTrack = this.localStream.getVideoTracks()[0];
      if (oldVideoTrack) {
        oldVideoTrack.stop();
        this.localStream.removeTrack(oldVideoTrack);
      }
      this.localStream.addTrack(newVideoTrack);
      
      const myVideo = document.getElementById('localVideoElement');
      if (myVideo) myVideo.srcObject = this.localStream;
      
      for (const [peerId, pc] of Object.entries(this.peerConnections)) {
        const sender = pc.getSenders().find(s => s.track && s.track.kind === 'video');
        if (sender) {
          sender.replaceTrack(newVideoTrack);
        }
      }
    } catch (err) {
      console.warn('Camera flip not supported or available:', err);
    }
  },

  async toggleScreenShare() {
    if (this.isScreenSharing) {
      // Revert to camera
      if (this.localScreenStream) {
        this.localScreenStream.getTracks().forEach(t => t.stop());
      }
      this.isScreenSharing = false;
      const myTile = document.getElementById('localVideoTile');
      if (myTile) myTile.classList.remove('screen-share-active');
      await this.setupLocalMedia();
      document.getElementById('shareScreenLabel').textContent = 'Share Screen';
    } else {
      try {
        this.localScreenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        this.isScreenSharing = true;

        const screenTrack = this.localScreenStream.getVideoTracks()[0];
        const myVideo = document.getElementById('localVideoElement');
        if (myVideo) myVideo.srcObject = this.localScreenStream;

        const myTile = document.getElementById('localVideoTile');
        if (myTile) myTile.classList.add('screen-share-active');

        // Replace track on all peer connections
        for (const [peerId, pc] of Object.entries(this.peerConnections)) {
          const sender = pc.getSenders().find(s => s.track && s.track.kind === 'video');
          if (sender) sender.replaceTrack(screenTrack);
        }

        document.getElementById('shareScreenLabel').textContent = 'Stop Share';

        screenTrack.onended = () => {
          this.toggleScreenShare();
        };
      } catch (err) {
        console.warn('Screen share canceled or denied:', err);
      }
    }
  },

  toggleHandRaise() {
    this.isHandRaised = !this.isHandRaised;
    AppState.socket.emit('toggle_hand_raise', {
      meeting_code: this.currentMeetingCode
    });
    const badge = document.getElementById('localHandBadge');
    if (badge) badge.style.display = this.isHandRaised ? 'flex' : 'none';
    const btn = document.getElementById('btnRaiseHand');
    if (btn) btn.classList.toggle('active', this.isHandRaised);
  },

  toggleSideDrawer(tab) {
    const drawer = document.getElementById('meetingSideDrawer');
    if (!drawer) return;

    if (this.activeDrawerTab === tab && drawer.classList.contains('show')) {
      drawer.classList.remove('show');
      this.activeDrawerTab = null;
      return;
    }

    this.activeDrawerTab = tab;
    drawer.classList.add('show');

    const chatPane = document.getElementById('meetingChatPane');
    const partPane = document.getElementById('meetingParticipantsPane');
    const titleEl = document.getElementById('drawerTitle');

    if (tab === 'chat') {
      if (titleEl) titleEl.textContent = 'Meeting Chat';
      if (chatPane) chatPane.style.display = 'flex';
      if (partPane) partPane.style.display = 'none';
      const badge = document.getElementById('meetingChatUnreadBadge');
      if (badge) badge.style.display = 'none';
    } else if (tab === 'participants') {
      if (titleEl) titleEl.textContent = `Participants (${Object.keys(this.participants).length + 1})`;
      if (chatPane) chatPane.style.display = 'none';
      if (partPane) partPane.style.display = 'flex';
      this.renderParticipantsListDrawer();
    }
  },

  renderParticipantsListDrawer() {
    const listEl = document.getElementById('participantsListDrawer');
    if (!listEl) return;

    let html = `
      <div class="participant-row">
        <div class="participant-info">
          <div class="user-avatar" style="width:28px; height:28px; font-size:0.75rem; background-color:${AppState.currentUser.avatar_color};">
            ${getInitials(AppState.currentUser.display_name)}
          </div>
          <span>${escapeHtml(AppState.currentUser.display_name)} (Host / You)</span>
        </div>
      </div>
    `;

    for (const [pid, p] of Object.entries(this.participants)) {
      html += `
        <div class="participant-row">
          <div class="participant-info">
            <div class="user-avatar" style="width:28px; height:28px; font-size:0.75rem; background-color:${p.avatar_color || '#0E71EB'};">
              ${getInitials(p.display_name)}
            </div>
            <span>${escapeHtml(p.display_name)}</span>
          </div>
          <div class="participant-ctrls">
            <button class="btn-secondary" style="padding:2px 8px; font-size:0.72rem;" onclick="MeetingModule.hostMutePeer('${pid}')">Mute</button>
          </div>
        </div>
      `;
    }

    listEl.innerHTML = html;
  },

  hostMutePeer(peerId) {
    AppState.socket.emit('host_mute_participant', {
      meeting_code: this.currentMeetingCode,
      target_peer_id: peerId
    });
  },

  appendMeetingChatMessage(msg) {
    const container = document.getElementById('meetingChatMessagesContainer');
    if (!container) return;

    const el = document.createElement('div');
    el.className = 'meeting-chat-msg';
    el.innerHTML = `
      <div class="meeting-chat-sender">
        <span>${escapeHtml(msg.sender_name)}</span>
        <span style="font-size:0.7rem; color:var(--text-dim);">${msg.timestamp}</span>
      </div>
      <div>${escapeHtml(msg.message)}</div>
    `;
    container.appendChild(el);
    container.scrollTop = container.scrollHeight;

    // Show unread indicator if drawer is closed
    if (this.activeDrawerTab !== 'chat') {
      const badge = document.getElementById('meetingChatUnreadBadge');
      if (badge) badge.style.display = 'block';
    }
  },

  async showInviteModal() {
    if (!this.currentMeetingCode) return;
    try {
      const res = await fetch(`/api/meetings/${this.currentMeetingCode}`);
      const data = await res.json();
      
      const qrImg = document.getElementById('meetingQrImg');
      const linkInp = document.getElementById('meetingInviteLinkInput');
      if (qrImg) qrImg.src = data.qr_code;
      if (linkInp) linkInp.value = data.invite_url;
      
      openModal('meetingInviteModal');
    } catch (e) {
      console.error(e);
    }
  },

  leaveMeeting() {
    if (this.localStream) {
      this.localStream.getTracks().forEach(t => t.stop());
    }
    if (this.localScreenStream) {
      this.localScreenStream.getTracks().forEach(t => t.stop());
    }

    for (const [pid, pc] of Object.entries(this.peerConnections)) {
      pc.close();
    }
    this.peerConnections = {};

    AppState.socket.emit('leave_meeting', {
      meeting_code: this.currentMeetingCode
    });

    const meetingScreen = document.getElementById('meetingScreen');
    if (meetingScreen) meetingScreen.classList.remove('active');

    window.location.hash = '';
    this.currentMeetingCode = null;

    // Reset status to online
    AppState.socket.emit('user_online', {
      user_id: AppState.currentUser.id,
      status: 'online'
    });
  }
};

window.MeetingModule = MeetingModule;
