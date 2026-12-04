/**
 * Carryo Zoom Whiteboard - Collaborative Drawing Canvas Module
 */

const WhiteboardModule = {
  canvas: null,
  ctx: null,
  isDrawing: false,
  currentTool: 'pen', // 'pen' | 'highlighter' | 'eraser' | 'line' | 'rect' | 'circle'
  currentColor: '#0e71eb',
  brushSize: 3,
  startX: 0,
  startY: 0,
  snapshot: null,

  init() {
    this.canvas = document.getElementById('whiteboardCanvas');
    if (!this.canvas) return;
    this.ctx = this.canvas.getContext('2d');

    this.resizeCanvas();
    window.addEventListener('resize', () => this.resizeCanvas());

    this.setupDrawingListeners();
    this.setupToolbarListeners();
    this.setupSocketListeners();
  },

  resizeCanvas() {
    if (!this.canvas) return;
    const parent = this.canvas.parentElement;
    if (parent) {
      // Save content before resizing
      const tempImg = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);
      this.canvas.width = parent.clientWidth;
      this.canvas.height = parent.clientHeight;
      this.ctx.putImageData(tempImg, 0, 0);
    }
  },

  setupDrawingListeners() {
    const c = this.canvas;

    const getPos = (e) => {
      const rect = c.getBoundingClientRect();
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const clientY = e.touches ? e.touches[0].clientY : e.clientY;
      return {
        x: clientX - rect.left,
        y: clientY - rect.top
      };
    };

    const startDraw = (e) => {
      if (e.touches) e.preventDefault();
      this.isDrawing = true;
      const pos = getPos(e);
      this.startX = pos.x;
      this.startY = pos.y;
      this.snapshot = this.ctx.getImageData(0, 0, c.width, c.height);

      this.ctx.beginPath();
      this.ctx.moveTo(this.startX, this.startY);
    };

    const draw = (e) => {
      if (!this.isDrawing) return;
      if (e.touches) e.preventDefault();
      const pos = getPos(e);
      const currentX = pos.x;
      const currentY = pos.y;

      if (this.currentTool === 'pen' || this.currentTool === 'eraser' || this.currentTool === 'highlighter') {
        this.ctx.lineTo(currentX, currentY);
        this.ctx.strokeStyle = this.currentTool === 'eraser' ? '#ffffff' : this.currentColor;
        this.ctx.lineWidth = this.currentTool === 'eraser' ? this.brushSize * 4 : (this.currentTool === 'highlighter' ? 16 : this.brushSize);
        this.ctx.lineCap = 'round';
        this.ctx.lineJoin = 'round';
        this.ctx.globalAlpha = this.currentTool === 'highlighter' ? 0.35 : 1.0;
        this.ctx.stroke();

        // Broadcast stroke
        AppState.socket.emit('whiteboard_draw', {
          room_id: MeetingModule.currentMeetingCode || 'global',
          stroke: {
            tool: this.currentTool,
            x0: this.startX,
            y0: this.startY,
            x1: currentX,
            y1: currentY,
            color: this.currentColor,
            size: this.brushSize
          }
        });

        this.startX = currentX;
        this.startY = currentY;
      } else {
        // Shapes preview (restore snapshot)
        this.ctx.putImageData(this.snapshot, 0, 0);
        this.ctx.beginPath();
        this.ctx.strokeStyle = this.currentColor;
        this.ctx.lineWidth = this.brushSize;
        this.ctx.globalAlpha = 1.0;

        if (this.currentTool === 'line') {
          this.ctx.moveTo(this.startX, this.startY);
          this.ctx.lineTo(currentX, currentY);
        } else if (this.currentTool === 'rect') {
          this.ctx.strokeRect(this.startX, this.startY, currentX - this.startX, currentY - this.startY);
        } else if (this.currentTool === 'circle') {
          const radius = Math.sqrt(Math.pow(currentX - this.startX, 2) + Math.pow(currentY - this.startY, 2));
          this.ctx.arc(this.startX, this.startY, radius, 0, 2 * Math.PI);
        }
        this.ctx.stroke();
      }
    };

    const stopDraw = (e) => {
      if (!this.isDrawing) return;
      if (e.touches) e.preventDefault();
      this.isDrawing = false;
      this.ctx.globalAlpha = 1.0;

      // For shapes, broadcast final shape
      if (['line', 'rect', 'circle'].includes(this.currentTool)) {
        const pos = e.changedTouches ? {
          x: e.changedTouches[0].clientX - c.getBoundingClientRect().left,
          y: e.changedTouches[0].clientY - c.getBoundingClientRect().top
        } : getPos(e);

        AppState.socket.emit('whiteboard_draw', {
          room_id: MeetingModule.currentMeetingCode || 'global',
          stroke: {
            tool: this.currentTool,
            x0: this.startX,
            y0: this.startY,
            x1: pos.x,
            y1: pos.y,
            color: this.currentColor,
            size: this.brushSize
          }
        });
      }
    };

    // Mouse listeners
    c.addEventListener('mousedown', startDraw);
    c.addEventListener('mousemove', draw);
    c.addEventListener('mouseup', stopDraw);
    c.addEventListener('mouseleave', stopDraw);

    // Touch listeners (Mobile & Tablet)
    c.addEventListener('touchstart', startDraw, { passive: false });
    c.addEventListener('touchmove', draw, { passive: false });
    c.addEventListener('touchend', stopDraw, { passive: false });
    c.addEventListener('touchcancel', stopDraw, { passive: false });
  },

  setupToolbarListeners() {
    // Tools
    document.querySelectorAll('.wb-tool-btn[data-tool]').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.wb-tool-btn[data-tool]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.currentTool = btn.dataset.tool;
      });
    });

    // Colors
    document.querySelectorAll('.wb-color-swatch').forEach(swatch => {
      swatch.addEventListener('click', () => {
        document.querySelectorAll('.wb-color-swatch').forEach(s => s.classList.remove('active'));
        swatch.classList.add('active');
        this.currentColor = swatch.dataset.color;
      });
    });

    // Clear Board
    const btnClear = document.getElementById('btnClearWhiteboard');
    if (btnClear) {
      btnClear.addEventListener('click', () => {
        if (confirm('Clear the entire whiteboard?')) {
          this.clearBoard();
          AppState.socket.emit('whiteboard_clear', {
            room_id: MeetingModule.currentMeetingCode || 'global'
          });
        }
      });
    }

    // Save as Image
    const btnSave = document.getElementById('btnSaveWhiteboard');
    if (btnSave) {
      btnSave.addEventListener('click', () => {
        const link = document.createElement('a');
        link.download = `carryo_whiteboard_${Date.now()}.png`;
        link.href = this.canvas.toDataURL('image/png');
        link.click();
      });
    }
  },

  setupSocketListeners() {
    AppState.socket.on('whiteboard_draw', (stroke) => {
      this.drawRemoteStroke(stroke);
    });

    AppState.socket.on('whiteboard_clear', () => {
      this.clearBoard();
    });

    AppState.socket.on('whiteboard_history', (data) => {
      if (data.strokes) {
        data.strokes.forEach(s => this.drawRemoteStroke(s));
      }
    });

    // Join room
    AppState.socket.emit('join_whiteboard', { room_id: 'global' });
  },

  drawRemoteStroke(s) {
    if (!this.ctx) return;
    this.ctx.beginPath();
    this.ctx.strokeStyle = s.tool === 'eraser' ? '#ffffff' : s.color;
    this.ctx.lineWidth = s.tool === 'eraser' ? s.size * 4 : (s.tool === 'highlighter' ? 16 : s.size);
    this.ctx.lineCap = 'round';
    this.ctx.lineJoin = 'round';
    this.ctx.globalAlpha = s.tool === 'highlighter' ? 0.35 : 1.0;

    if (s.tool === 'line') {
      this.ctx.moveTo(s.x0, s.y0);
      this.ctx.lineTo(s.x1, s.y1);
      this.ctx.stroke();
    } else if (s.tool === 'rect') {
      this.ctx.strokeRect(s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0);
    } else if (s.tool === 'circle') {
      const radius = Math.sqrt(Math.pow(s.x1 - s.x0, 2) + Math.pow(s.y1 - s.y0, 2));
      this.ctx.arc(s.x0, s.y0, radius, 0, 2 * Math.PI);
      this.ctx.stroke();
    } else {
      this.ctx.moveTo(s.x0, s.y0);
      this.ctx.lineTo(s.x1, s.y1);
      this.ctx.stroke();
    }
    this.ctx.globalAlpha = 1.0;
  },

  clearBoard() {
    if (this.ctx && this.canvas) {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
  }
};

window.WhiteboardModule = WhiteboardModule;
