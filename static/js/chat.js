/**
 * Carryo Zoom Chat - Real-Time Messaging & Rich Collaboration Module
 */

const ChatModule = {
  currentRoom: null,
  activeMessages: [],
  typingTimeout: null,
  mediaRecorder: null,
  recordedAudioChunks: [],
  recordInterval: null,
  recordSeconds: 0,

  init() {
    this.setupSocketListeners();
    this.setupInputListeners();
    this.setupEmojiPicker();
    this.setupVoiceRecording();
    this.setupFileUpload();
  },

  setupSocketListeners() {
    const socket = AppState.socket;

    socket.on('new_message', (msg) => {
      // Check if message belongs to active channel or active DM
      const isCurrentChannel = AppState.currentChannel && msg.channel_id === AppState.currentChannel.id;
      const isCurrentDM = AppState.currentDMUser && 
        !msg.channel_id && 
        ((msg.sender_id === AppState.currentDMUser.id && msg.recipient_id === AppState.currentUser.id) ||
         (msg.sender_id === AppState.currentUser.id && msg.recipient_id === AppState.currentDMUser.id));

      if (isCurrentChannel || isCurrentDM) {
        this.appendMessage(msg);
        this.scrollToBottom();
      }

      // Play audio chime if sent by someone else
      if (msg.sender_id !== AppState.currentUser.id) {
        SoundEffects.playMessageChime();
      }
    });

    socket.on('reaction_updated', (data) => {
      this.updateReactionsUI(data.message_id, data.reactions);
    });

    socket.on('user_typing', (data) => {
      if (data.sender_id !== AppState.currentUser.id) {
        this.showTypingIndicator(data.user_name);
      }
    });

    socket.on('user_stop_typing', (data) => {
      if (data.sender_id !== AppState.currentUser.id) {
        this.hideTypingIndicator();
      }
    });

    socket.on('user_status_changed', (data) => {
      const u = AppState.users.find(user => user.id === data.user_id);
      if (u) {
        u.status = data.status;
        u.last_seen = data.last_seen;
        if (data.custom_status) u.custom_status = data.custom_status;
        renderDirectMessagesList();
        renderUserSwitcherList();
      }
    });
  },

  async loadChannelConversation(channelId) {
    const socket = AppState.socket;
    if (this.currentRoom) {
      socket.emit('leave_channel', { channel_id: this.currentRoom });
    }
    this.currentRoom = channelId;
    socket.emit('join_channel', { channel_id: channelId });

    // Update Header
    const ch = AppState.currentChannel;
    document.getElementById('chatHeaderTitle').innerHTML = `<span>#</span> <span>${escapeHtml(ch.name)}</span>`;
    document.getElementById('chatHeaderTopic').textContent = ch.topic || 'Channel discussions';
    
    // Call button
    const callBtn = document.getElementById('chatHeaderCallBtn');
    if (callBtn) {
      callBtn.style.display = 'inline-flex';
      callBtn.onclick = () => MeetingModule.startInstantMeeting(ch.id, `Meeting in #${ch.name}`);
    }

    // Fetch messages
    try {
      const res = await fetch(`/api/channels/${channelId}/messages`);
      const msgs = await res.json();
      this.activeMessages = msgs;
      this.renderMessages(msgs);
      this.scrollToBottom();
    } catch (e) {
      console.error(e);
    }
  },

  async loadDMConversation(otherUserId) {
    const socket = AppState.socket;
    if (this.currentRoom) {
      socket.emit('leave_channel', { channel_id: this.currentRoom });
      this.currentRoom = null;
    }

    socket.emit('join_dm', {
      user1: AppState.currentUser.id,
      user2: otherUserId
    });

    const otherUser = AppState.currentDMUser;
    document.getElementById('chatHeaderTitle').innerHTML = `
      <div class="user-avatar" style="width:26px; height:26px; font-size:0.75rem; background-color:${otherUser.avatar_color};">
        ${getInitials(otherUser.display_name)}
      </div>
      <span>${escapeHtml(otherUser.display_name)}</span>
    `;
    document.getElementById('chatHeaderTopic').textContent = otherUser.custom_status || otherUser.email || otherUser.status;

    // Call button
    const callBtn = document.getElementById('chatHeaderCallBtn');
    if (callBtn) {
      callBtn.style.display = 'inline-flex';
      callBtn.onclick = () => MeetingModule.startInstantMeeting(null, `Direct Call with ${otherUser.display_name}`);
    }

    try {
      const res = await fetch(`/api/dms/${otherUserId}/messages`);
      const msgs = await res.json();
      this.activeMessages = msgs;
      this.renderMessages(msgs);
      this.scrollToBottom();
    } catch (e) {
      console.error(e);
    }
  },

  renderMessages(messages) {
    const container = document.getElementById('chatMessagesContainer');
    if (!container) return;
    
    if (messages.length === 0) {
      container.innerHTML = `
        <div style="text-align:center; padding:40px 20px; color:var(--text-dim);">
          <div style="font-size:2rem; margin-bottom:8px;">💬</div>
          <div style="font-weight:600; font-size:0.95rem;">This is the start of something great.</div>
          <div style="font-size:0.8rem; margin-top:4px;">Send a message, start a video call, or share a file to begin!</div>
        </div>
      `;
      return;
    }

    container.innerHTML = messages.map(m => this.createMessageHtml(m)).join('');
  },

  createMessageHtml(msg) {
    const isMe = msg.sender_id === AppState.currentUser.id;
    const sender = msg.sender || { display_name: 'Unknown', avatar_color: '#0E71EB' };
    const avatarColor = sender.avatar_color || '#0E71EB';

    // Reactions HTML
    let reactionsHtml = '';
    if (msg.reactions && Object.keys(msg.reactions).length > 0) {
      reactionsHtml = `<div class="reactions-row">` + Object.entries(msg.reactions).map(([emoji, data]) => {
        const reactedByMe = data.user_ids && data.user_ids.includes(AppState.currentUser.id);
        return `
          <button class="reaction-pill ${reactedByMe ? 'reacted-by-me' : ''}" onclick="ChatModule.toggleReaction(${msg.id}, '${emoji}')" title="${data.users.join(', ')}">
            <span>${emoji}</span>
            <span>${data.count}</span>
          </button>
        `;
      }).join('') + `</div>`;
    }

    // Attachments HTML
    let attachmentHtml = '';
    if (msg.file_url) {
      const isImg = /\.(jpg|jpeg|png|gif|webp)$/i.test(msg.file_url);
      const isAudio = /\.(mp3|wav|webm|ogg)$/i.test(msg.file_url) || msg.message_type === 'voice';

      if (isImg) {
        attachmentHtml = `
          <div class="attachment-card">
            <img src="${msg.file_url}" alt="Attachment" class="attachment-image" onclick="window.open('${msg.file_url}', '_blank')">
          </div>
        `;
      } else if (isAudio) {
        attachmentHtml = `
          <div class="audio-player-box">
            <span>🎙️</span>
            <audio controls src="${msg.file_url}"></audio>
          </div>
        `;
      } else {
        attachmentHtml = `
          <div class="attachment-card">
            <a href="${msg.file_url}" target="_blank" download class="attachment-doc">
              <span style="font-size:1.5rem;">📄</span>
              <div class="doc-info">
                <div class="doc-name">${escapeHtml(msg.file_name || 'Download File')}</div>
                <div class="doc-size">${formatBytes(msg.file_size)}</div>
              </div>
              <span style="color:var(--accent-blue); font-size:0.85rem;">Download</span>
            </a>
          </div>
        `;
      }
    }

    // Meeting invite card
    let inviteCard = '';
    if (msg.message_type === 'meeting_invite') {
      const matchCode = msg.content.match(/`(\d{3}-\d{3}-\d{3})`/);
      const meetingCode = matchCode ? matchCode[1] : '';
      inviteCard = `
        <div class="meeting-invite-card">
          <div class="meeting-invite-header">
            <span>🎥</span> <span>Carryo Zoom Meeting</span>
          </div>
          <div class="meeting-invite-body">
            You're invited to join a live video conference!
          </div>
          ${meetingCode ? `
            <button class="meeting-invite-btn" onclick="MeetingModule.joinMeeting('${meetingCode}')">
              <span>▶</span> <span>Join Meeting Now</span>
            </button>
          ` : ''}
        </div>
      `;
    }

    // Quote Reply HTML
    let replySnippetHtml = '';
    if (msg.reply_to) {
      replySnippetHtml = `
        <div class="reply-snippet-box">
          <div class="reply-snippet-author">${escapeHtml(msg.reply_to.sender_name)}</div>
          <div>${escapeHtml(msg.reply_to.content)}</div>
        </div>
      `;
    }

    const formattedContent = this.formatMarkdown(msg.content);

    return `
      <div class="message-row" id="msg-${msg.id}">
        <div class="message-avatar" style="background-color: ${avatarColor};">
          ${getInitials(sender.display_name)}
        </div>
        <div class="message-body">
          <div class="message-meta">
            <span class="sender-name">${escapeHtml(sender.display_name)}</span>
            <span class="message-time">${msg.timestamp || ''}</span>
            ${msg.is_pinned ? `<span class="message-pin-badge">📌 Pinned</span>` : ''}
          </div>
          ${replySnippetHtml}
          <div class="message-text">${formattedContent}</div>
          ${attachmentHtml}
          ${inviteCard}
          ${reactionsHtml}
        </div>

        <!-- Floating Hover Action Toolbar -->
        <div class="message-actions-bar">
          <button class="btn-msg-action" onclick="ChatModule.toggleReaction(${msg.id}, '👍')" title="Thumbs up">👍</button>
          <button class="btn-msg-action" onclick="ChatModule.toggleReaction(${msg.id}, '❤️')" title="Heart">❤️</button>
          <button class="btn-msg-action" onclick="ChatModule.toggleReaction(${msg.id}, '🚀')" title="Rocket">🚀</button>
          <button class="btn-msg-action" onclick="ChatModule.startReply(${msg.id}, '${escapeHtml(sender.display_name)}', '${escapeHtml(msg.content.slice(0, 50))}')" title="Reply">↩️</button>
          <button class="btn-msg-action" onclick="ChatModule.togglePin(${msg.id})" title="Pin message">📌</button>
          ${isMe ? `<button class="btn-msg-action delete-btn" onclick="ChatModule.deleteMessage(${msg.id})" title="Delete message">🗑️</button>` : ''}
        </div>
      </div>
    `;
  },

  appendMessage(msg) {
    const container = document.getElementById('chatMessagesContainer');
    if (!container) return;
    
    // Check if replacing placeholder empty view
    if (container.querySelector('.message-row') === null) {
      container.innerHTML = '';
    }

    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = this.createMessageHtml(msg);
    container.appendChild(tempDiv.firstElementChild);
  },

  scrollToBottom() {
    const container = document.getElementById('chatMessagesContainer');
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  },

  setupInputListeners() {
    const textarea = document.getElementById('chatInputTextarea');
    const sendBtn = document.getElementById('btnSendMessage');

    if (textarea) {
      // Auto-grow textarea
      textarea.addEventListener('input', () => {
        textarea.style.height = 'auto';
        textarea.style.height = Math.min(textarea.scrollHeight, 140) + 'px';
        this.emitTyping();
      });

      // Enter to send, Shift+Enter for new line
      textarea.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          this.sendMessage();
        }
      });
    }

    if (sendBtn) {
      sendBtn.addEventListener('click', () => this.sendMessage());
    }

    // Formatting Toolbar buttons
    document.querySelectorAll('.format-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const fmt = btn.dataset.format;
        this.applyFormatting(fmt);
      });
    });

    // Reply Cancel
    const cancelReplyBtn = document.getElementById('replyCancelBtn');
    if (cancelReplyBtn) {
      cancelReplyBtn.addEventListener('click', () => this.cancelReply());
    }

    // Pinned Drawer Toggle
    const pinBtn = document.getElementById('chatHeaderPinBtn');
    if (pinBtn) {
      pinBtn.addEventListener('click', () => this.togglePinnedDrawer());
    }
  },

  emitTyping() {
    clearTimeout(this.typingTimeout);
    AppState.socket.emit('typing', {
      channel_id: AppState.currentChannel ? AppState.currentChannel.id : null,
      recipient_id: AppState.currentDMUser ? AppState.currentDMUser.id : null,
      sender_id: AppState.currentUser.id,
      user_name: AppState.currentUser.display_name
    });

    this.typingTimeout = setTimeout(() => {
      AppState.socket.emit('stop_typing', {
        channel_id: AppState.currentChannel ? AppState.currentChannel.id : null,
        recipient_id: AppState.currentDMUser ? AppState.currentDMUser.id : null,
        sender_id: AppState.currentUser.id
      });
    }, 2000);
  },

  showTypingIndicator(userName) {
    const bar = document.getElementById('typingBar');
    const text = document.getElementById('typingText');
    if (bar && text) {
      text.textContent = `${userName} is typing...`;
      bar.style.display = 'flex';
    }
  },

  hideTypingIndicator() {
    const bar = document.getElementById('typingBar');
    if (bar) bar.style.display = 'none';
  },

  sendMessage(fileData = null, messageType = 'text') {
    const textarea = document.getElementById('chatInputTextarea');
    const content = textarea ? textarea.value.trim() : '';

    if (!content && !fileData) return;

    const payload = {
      sender_id: AppState.currentUser.id,
      channel_id: AppState.currentChannel ? AppState.currentChannel.id : null,
      recipient_id: AppState.currentDMUser ? AppState.currentDMUser.id : null,
      content: content,
      message_type: messageType,
      reply_to_id: AppState.replyingTo ? AppState.replyingTo.id : null
    };

    if (fileData) {
      payload.file_url = fileData.file_url;
      payload.file_name = fileData.file_name;
      payload.file_size = fileData.file_size;
    }

    AppState.socket.emit('send_message', payload);

    if (textarea) {
      textarea.value = '';
      textarea.style.height = 'auto';
    }
    this.cancelReply();
  },

  startReply(messageId, senderName, preview) {
    AppState.replyingTo = { id: messageId, name: senderName, preview };
    const banner = document.getElementById('replyBanner');
    const textEl = document.getElementById('replyBannerText');
    if (banner && textEl) {
      textEl.textContent = `Replying to ${senderName}: "${preview}"`;
      banner.classList.add('show');
    }
    const textarea = document.getElementById('chatInputTextarea');
    if (textarea) textarea.focus();
  },

  cancelReply() {
    AppState.replyingTo = null;
    const banner = document.getElementById('replyBanner');
    if (banner) banner.classList.remove('show');
  },

  async togglePin(messageId) {
    try {
      const res = await fetch(`/api/messages/${messageId}/pin`, { method: 'POST' });
      const data = await res.json();
      const badge = document.querySelector(`#msg-${messageId} .message-pin-badge`);
      if (data.is_pinned) {
        if (!badge) {
          const meta = document.querySelector(`#msg-${messageId} .message-meta`);
          if (meta) {
            const span = document.createElement('span');
            span.className = 'message-pin-badge';
            span.innerHTML = '📌 Pinned';
            meta.appendChild(span);
          }
        }
      } else {
        if (badge) badge.remove();
      }
    } catch (e) {
      console.error(e);
    }
  },

  async togglePinnedDrawer() {
    const drawer = document.getElementById('pinnedDrawer');
    if (!drawer) return;
    
    if (drawer.classList.contains('show')) {
      drawer.classList.remove('show');
      return;
    }

    const param = AppState.currentChannel ? `channel_id=${AppState.currentChannel.id}` : `other_user_id=${AppState.currentDMUser.id}`;
    try {
      const res = await fetch(`/api/messages/pinned?${param}`);
      const pinned = await res.json();
      const contentEl = document.getElementById('pinnedDrawerContent');
      if (pinned.length === 0) {
        contentEl.textContent = 'No pinned messages in this conversation.';
      } else {
        contentEl.innerHTML = `📌 <b>${pinned.length} Pinned Item(s):</b> ` + pinned.map(p => `"${escapeHtml(p.content.slice(0, 45))}..."`).join(' | ');
      }
      drawer.classList.add('show');
    } catch (e) {
      console.error(e);
    }
  },

  async deleteMessage(messageId) {
    if (!confirm('Are you sure you want to delete this message?')) return;
    try {
      const res = await fetch(`/api/messages/${messageId}`, { method: 'DELETE' });
      if (res.ok) {
        const textEl = document.querySelector(`#msg-${messageId} .message-text`);
        if (textEl) textEl.textContent = '[This message was deleted]';
      }
    } catch (e) {
      console.error(e);
    }
  },

  toggleReaction(messageId, emoji) {
    AppState.socket.emit('message_reaction', {
      message_id: messageId,
      user_id: AppState.currentUser.id,
      emoji: emoji
    });
  },

  updateReactionsUI(messageId, reactionMap) {
    const msgEl = document.getElementById(`msg-${messageId}`);
    if (!msgEl) return;
    let row = msgEl.querySelector('.reactions-row');

    if (!reactionMap || Object.keys(reactionMap).length === 0) {
      if (row) row.remove();
      return;
    }

    if (!row) {
      row = document.createElement('div');
      row.className = 'reactions-row';
      msgEl.querySelector('.message-body').appendChild(row);
    }

    row.innerHTML = Object.entries(reactionMap).map(([emoji, data]) => {
      const reactedByMe = data.user_ids && data.user_ids.includes(AppState.currentUser.id);
      return `
        <button class="reaction-pill ${reactedByMe ? 'reacted-by-me' : ''}" onclick="ChatModule.toggleReaction(${messageId}, '${emoji}')" title="${data.users.join(', ')}">
          <span>${emoji}</span>
          <span>${data.count}</span>
        </button>
      `;
    }).join('');
  },

  applyFormatting(type) {
    const textarea = document.getElementById('chatInputTextarea');
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = textarea.value.substring(start, end);

    let replacement = '';
    if (type === 'bold') replacement = `**${selected || 'bold text'}**`;
    if (type === 'italic') replacement = `*${selected || 'italic text'}*`;
    if (type === 'code') replacement = selected.includes('\n') ? `\`\`\`\n${selected || 'code here'}\n\`\`\`` : `\`${selected || 'code'}\``;
    if (type === 'list') replacement = `\n- ${selected || 'item'}`;

    textarea.setRangeText(replacement, start, end, 'end');
    textarea.focus();
  },

  setupEmojiPicker() {
    const btn = document.getElementById('btnEmojiPicker');
    const popup = document.getElementById('emojiPickerPopup');
    if (!btn || !popup) return;

    const emojis = [
      '😀','😃','😄','😁','😆','😅','😂','🤣','😊','😇','🙂','🙃','😉','😌','😍','🥰',
      '😘','😗','😙','😚','😋','😛','😜','🤪','😝','🤑','🤗','🤭','🤫','🤔','🤐','🤨',
      '😐','😑','😶','😏','😒','🙄','😬','🤥','😌','😔','😪','🤤','😴','😷','🤒','🤕',
      '👍','👎','👏','🙌','👐','🤲','🤝','🙏','✌️','🤞','🤟','🤘','🤙','👈','👉','👆',
      '🖕','👇','☝️','👌','🤌','🤏','✍️','👋','🎉','🚀','🔥','✨','💯','💡','💻','📱'
    ];

    popup.innerHTML = `<div class="emoji-grid">` + emojis.map(e => `
      <button class="emoji-btn" onclick="ChatModule.insertEmoji('${e}')">${e}</button>
    `).join('') + `</div>`;

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      popup.classList.toggle('show');
    });

    document.addEventListener('click', () => popup.classList.remove('show'));
  },

  insertEmoji(emoji) {
    const textarea = document.getElementById('chatInputTextarea');
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    textarea.setRangeText(emoji, start, end, 'end');
    textarea.focus();
  },

  setupFileUpload() {
    const fileInput = document.getElementById('chatFileInput');
    const attachBtn = document.getElementById('btnAttachFile');

    if (attachBtn && fileInput) {
      attachBtn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        const formData = new FormData();
        formData.append('file', file);

        try {
          const res = await fetch('/api/upload', {
            method: 'POST',
            body: formData
          });
          const data = await res.json();
          if (res.ok) {
            this.sendMessage(data, data.is_image ? 'image' : 'file');
          } else {
            alert(data.error || 'Upload failed');
          }
        } catch (err) {
          console.error('File upload error:', err);
        } finally {
          fileInput.value = '';
        }
      });
    }
  },

  setupVoiceRecording() {
    const micBtn = document.getElementById('btnVoiceRecord');
    const statusEl = document.getElementById('voiceRecordStatus');
    const timerEl = document.getElementById('voiceRecordTimer');

    if (!micBtn) return;

    micBtn.addEventListener('click', async () => {
      if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
        // Stop recording and send
        this.mediaRecorder.stop();
        micBtn.classList.remove('recording');
        if (statusEl) statusEl.style.display = 'none';
        clearInterval(this.recordInterval);
      } else {
        // Start recording
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          this.recordedAudioChunks = [];
          this.mediaRecorder = new MediaRecorder(stream);

          this.mediaRecorder.ondataavailable = (e) => {
            if (e.data.size > 0) this.recordedAudioChunks.push(e.data);
          };

          this.mediaRecorder.onstop = async () => {
            stream.getTracks().forEach(track => track.stop());
            const blob = new Blob(this.recordedAudioChunks, { type: 'audio/webm' });
            const formData = new FormData();
            formData.append('file', blob, `voice_memo_${Date.now()}.webm`);

            try {
              const res = await fetch('/api/upload', {
                method: 'POST',
                body: formData
              });
              const data = await res.json();
              if (res.ok) {
                this.sendMessage(data, 'voice');
              }
            } catch (err) {
              console.error('Voice memo upload error:', err);
            }
          };

          this.mediaRecorder.start();
          micBtn.classList.add('recording');
          if (statusEl) statusEl.style.display = 'flex';
          this.recordSeconds = 0;
          this.recordInterval = setInterval(() => {
            this.recordSeconds++;
            const m = Math.floor(this.recordSeconds / 60);
            const s = this.recordSeconds % 60;
            if (timerEl) timerEl.textContent = `${m}:${s < 10 ? '0' : ''}${s}`;
          }, 1000);

        } catch (err) {
          alert('Microphone permission required to record voice memos.');
        }
      }
    });
  },

  formatMarkdown(content) {
    if (!content) return '';
    let text = escapeHtml(content);

    // Code blocks: ```python ... ```
    text = text.replace(/```([a-zA-Z0-9]*)\n?([\s\S]*?)```/g, (match, lang, code) => {
      return `<pre><code>${code.trim()}</code></pre>`;
    });

    // Inline code: `code`
    text = text.replace(/`([^`]+)`/g, '<code>$1</code>');

    // Bold: **text**
    text = text.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');

    // Italic: *text*
    text = text.replace(/\*([^*]+)\*/g, '<i>$1</i>');

    // Line breaks to <br>
    text = text.replace(/\n/g, '<br>');

    return text;
  }
};

window.ChatModule = ChatModule;
