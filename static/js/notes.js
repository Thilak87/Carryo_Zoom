/**
 * Carryo Zoom Meeting Notes & AI Summary Generator
 */

const NotesModule = {
  currentNoteId: null,
  actionItems: [],

  init() {
    this.setupListeners();
    this.loadNotes();
  },

  async loadNotes() {
    try {
      const res = await fetch('/api/notes');
      const notes = await res.json();
      if (notes.length > 0) {
        const first = notes[0];
        this.currentNoteId = first.id;
        document.getElementById('notesTitleInput').value = first.title;
        document.getElementById('notesTextarea').value = first.content;
        this.actionItems = first.action_items || [];
        this.renderChecklist();
      }
    } catch (e) {
      console.error(e);
    }
  },

  setupListeners() {
    // Add action item
    const btnAdd = document.getElementById('btnAddActionItem');
    const inpItem = document.getElementById('newActionItemInput');

    const handleAddItem = () => {
      const text = inpItem.value.trim();
      if (!text) return;
      this.actionItems.push({ text: text, done: false });
      inpItem.value = '';
      this.renderChecklist();
      this.saveNotes();
    };

    if (btnAdd && inpItem) {
      btnAdd.addEventListener('click', handleAddItem);
      inpItem.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') handleAddItem();
      });
    }

    // Save notes on input
    const titleInp = document.getElementById('notesTitleInput');
    const textInp = document.getElementById('notesTextarea');

    let saveTimeout = null;
    const triggerAutoSave = () => {
      clearTimeout(saveTimeout);
      saveTimeout = setTimeout(() => this.saveNotes(), 800);
    };

    if (titleInp) titleInp.addEventListener('input', triggerAutoSave);
    if (textInp) textInp.addEventListener('input', triggerAutoSave);

    // AI Generate Summary button
    const btnAi = document.getElementById('btnGenerateAiSummary');
    if (btnAi) {
      btnAi.addEventListener('click', () => this.generateAiSummary());
    }

    // Export notes button
    const btnExport = document.getElementById('btnExportNotes');
    if (btnExport) {
      btnExport.addEventListener('click', () => this.exportNotes());
    }
  },

  renderChecklist() {
    const listEl = document.getElementById('checklistList');
    if (!listEl) return;

    if (this.actionItems.length === 0) {
      listEl.innerHTML = `<div style="font-size:0.82rem; color:var(--text-dim);">No action items yet. Add one below!</div>`;
      return;
    }

    listEl.innerHTML = this.actionItems.map((item, idx) => `
      <div class="checklist-item ${item.done ? 'done' : ''}">
        <input type="checkbox" ${item.done ? 'checked' : ''} onchange="NotesModule.toggleItem(${idx})">
        <span style="flex:1;">${escapeHtml(item.text)}</span>
        <button class="btn-icon-add" onclick="NotesModule.deleteItem(${idx})" title="Delete item">✕</button>
      </div>
    `).join('');
  },

  toggleItem(index) {
    if (this.actionItems[index]) {
      this.actionItems[index].done = !this.actionItems[index].done;
      this.renderChecklist();
      this.saveNotes();
    }
  },

  deleteItem(index) {
    this.actionItems.splice(index, 1);
    this.renderChecklist();
    this.saveNotes();
  },

  async saveNotes() {
    const title = document.getElementById('notesTitleInput').value.trim() || 'Meeting Minutes';
    const content = document.getElementById('notesTextarea').value;

    const payload = {
      title: title,
      content: content,
      action_items: this.actionItems
    };

    try {
      if (this.currentNoteId) {
        await fetch(`/api/notes/${this.currentNoteId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      } else {
        const res = await fetch('/api/notes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        this.currentNoteId = data.id;
      }
    } catch (e) {
      console.error(e);
    }
  },

  async generateAiSummary() {
    const title = document.getElementById('notesTitleInput').value.trim() || 'Sprint Sync';
    const notesText = document.getElementById('notesTextarea').value;

    const btnAi = document.getElementById('btnGenerateAiSummary');
    if (btnAi) btnAi.textContent = '✨ Generating AI Summary...';

    try {
      const res = await fetch('/api/notes/generate-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title,
          notes: notesText,
          participants: AppState.users.map(u => u.display_name)
        })
      });

      const summary = await res.json();
      document.getElementById('notesTextarea').value = summary.summary_markdown;
      this.actionItems = summary.action_items;
      this.renderChecklist();
      this.saveNotes();
      SoundEffects.playJoinSound();
    } catch (e) {
      console.error(e);
    } finally {
      if (btnAi) btnAi.textContent = '✨ Generate AI Summary';
    }
  },

  exportNotes() {
    const title = document.getElementById('notesTitleInput').value.trim() || 'Meeting_Notes';
    const content = document.getElementById('notesTextarea').value;
    
    let fullDoc = `${content}\n\n### Action Items Checklist:\n`;
    this.actionItems.forEach(item => {
      fullDoc += `- [${item.done ? 'x' : ' '}] ${item.text}\n`;
    });

    const blob = new Blob([fullDoc], { type: 'text/markdown' });
    const link = document.createElement('a');
    link.download = `${title.replace(/\s+/g, '_')}.md`;
    link.href = URL.createObjectURL(blob);
    link.click();
  }
};

window.NotesModule = NotesModule;
