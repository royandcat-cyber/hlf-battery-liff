// 高解析度手寫簽名板元件 (支援手機觸控、觸控筆與滑鼠，防捲動干擾)

export class SignaturePad {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.strokeColor = options.strokeColor || '#0F172A';
    this.lineWidth = options.lineWidth || 2.8;
    this.onChange = options.onChange || null;
    this.drawing = false;
    this.hasStroke = false;
    this.lastPoint = null;

    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);

    this.resize();
    this._bindEvents();
  }

  resize(preserveImage = false) {
    let prevData = null;
    if (preserveImage && this.hasStroke) {
      prevData = this.toDataURL();
    }
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(240, Math.round(rect.width || 320));
    const height = Math.max(140, Math.round(rect.height || 180));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.scale(dpr, dpr);
    this.logicalWidth = width;
    this.logicalHeight = height;

    this._fillWhiteBg();
    this._applyStrokeStyle();

    if (prevData) {
      this.loadDataUrl(prevData);
    }
  }

  _fillWhiteBg() {
    this.ctx.save();
    this.ctx.fillStyle = '#FFFFFF';
    this.ctx.fillRect(0, 0, this.logicalWidth, this.logicalHeight);
    this.ctx.restore();
  }

  _applyStrokeStyle() {
    this.ctx.strokeStyle = this.strokeColor;
    this.ctx.lineWidth = this.lineWidth;
    this.ctx.lineCap = 'round';
    this.ctx.lineJoin = 'round';
  }

  _getPoint(e) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  _onPointerDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    this.canvas.setPointerCapture?.(e.pointerId);
    this.drawing = true;
    const pt = this._getPoint(e);
    this.lastPoint = pt;
    this._applyStrokeStyle();
    this.ctx.beginPath();
    this.ctx.moveTo(pt.x, pt.y);
    // 單點輕觸也能留下圓點筆跡
    this.ctx.lineTo(pt.x + 0.1, pt.y + 0.1);
    this.ctx.stroke();
    if (!this.hasStroke) {
      this.hasStroke = true;
      this.onChange?.(true);
    }
  }

  _onPointerMove(e) {
    if (!this.drawing) return;
    e.preventDefault();
    const pt = this._getPoint(e);
    const midX = (this.lastPoint.x + pt.x) / 2;
    const midY = (this.lastPoint.y + pt.y) / 2;
    this.ctx.quadraticCurveTo(this.lastPoint.x, this.lastPoint.y, midX, midY);
    this.ctx.stroke();
    this.ctx.beginPath();
    this.ctx.moveTo(midX, midY);
    this.lastPoint = pt;
  }

  _onPointerUp(e) {
    if (!this.drawing) return;
    e.preventDefault();
    this.drawing = false;
    this.lastPoint = null;
    this.ctx.closePath();
    this.onChange?.(this.hasStroke);
  }

  _bindEvents() {
    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    this.canvas.addEventListener('pointermove', this._onPointerMove);
    this.canvas.addEventListener('pointerup', this._onPointerUp);
    this.canvas.addEventListener('pointercancel', this._onPointerUp);
  }

  destroy() {
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    this.canvas.removeEventListener('pointermove', this._onPointerMove);
    this.canvas.removeEventListener('pointerup', this._onPointerUp);
    this.canvas.removeEventListener('pointercancel', this._onPointerUp);
  }

  clear() {
    this._fillWhiteBg();
    this._applyStrokeStyle();
    this.hasStroke = false;
    this.onChange?.(false);
  }

  isEmpty() {
    return !this.hasStroke;
  }

  toDataURL() {
    return this.canvas.toDataURL('image/png');
  }

  loadDataUrl(dataUrl) {
    if (!dataUrl) return;
    const img = new Image();
    img.onload = () => {
      this._fillWhiteBg();
      this.ctx.drawImage(img, 0, 0, this.logicalWidth, this.logicalHeight);
      this.hasStroke = true;
      this.onChange?.(true);
    };
    img.src = dataUrl;
  }
}

// 壓縮現場交貨照片為輕量 JPEG (寬度上限 960px, 品質 0.72)
export function compressImageFile(file, maxWidth = 960, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('無法讀取照片檔案'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('無法解析圖片格式'));
      img.onload = () => {
        let w = img.width;
        let h = img.height;
        if (w > maxWidth) {
          h = Math.round((h * maxWidth) / w);
          w = maxWidth;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
