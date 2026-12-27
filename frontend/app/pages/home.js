/* 首页（单页整合）：上传素材 + 报警情况 + 检测任务。
 *
 * 顶部固定导航，点击平滑滚动到对应 section，滚动时高亮当前 section。
 * 数据策略：登录后并行拉「任务第 1 页 + 报警第 1 页」，任务列表滚到底自动加载下一页。
 */

/* ===================== 鉴权 + 导航 ===================== */
(async function () {
  await requireAuth();

  // 用户信息
  const u = AUTH.user;
  if (u) {
    $('#who').textContent = `${u.display_name || u.username}（${u.role === 'admin' ? '管理员' : '用户'}）`;
    const navSettings = $('#navSettings');
    if (navSettings && u.role === 'admin') navSettings.hidden = false;
  }

  // 退出
  $('#btnLogout').onclick = async () => {
    try { await api('/auth/logout', { method: 'POST' }); } catch { /* 忽略 */ }
    logoutLocal();
    location.replace('login.html');
  };

  // 导航点击：平滑滚动
  $$('.home-nav-links a').forEach((a) => {
    a.onclick = (e) => {
      if (!a.dataset.target) return;
      e.preventDefault();
      const sec = document.getElementById(a.dataset.target);
      if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
  });

  // 滚动高亮：观察每个 section，落在视口中间窄带的即为当前 section
  const links = $$('.home-nav-links a[data-target]');
  const byId = {};
  links.forEach((a) => { byId[a.dataset.target] = a; });
  const secs = ['secUpload', 'secAlerts', 'secTasks']
    .map((id) => document.getElementById(id))
    .filter(Boolean);
  const spy = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (en.isIntersecting) {
        links.forEach((l) => l.classList.remove('active'));
        const a = byId[en.target.id];
        if (a) a.classList.add('active');
      }
    });
  }, { rootMargin: '-40% 0px -55% 0px', threshold: 0 });
  secs.forEach((s) => spy.observe(s));

  // 三个业务模块（各自独立作用域，避免变量冲突）
  initUpload();
  initAlerts();
  initTasks();
})();

/* ===================== 上传素材 ===================== */
function initUpload() {
  (async function () {
    const canvas = $('#stage');
    const ctx = canvas.getContext('2d');

    const st = {
      media: null, img: null, regions: [], pending: [], drag: null, previewTag: '', thumb: null,
    };
    let drawing = false;

    const MIN_SIZE = 0.02;
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

    $('#fileRgb').addEventListener('change', (ev) => {
      const f = ev.target.files && ev.target.files[0];
      if (f) loadLocalPreview(f);
    });

    async function loadLocalPreview(file) {
      resetForNewFile();
      $('#cardRegion').style.display = '';
      const hint = $('#stageHint');
      hint.textContent = '正在从本地文件提取预览帧…';
      try {
        const isImage = file.type.startsWith('image/');
        const img = isImage ? await imageFromFile(file) : await firstFrameFromVideo(file);
        if (!img) {
          hint.textContent = '浏览器无法解码这个视频，上传完成后会用服务端预览帧';
          return;
        }
        setPreview(img, `${file.name}（${isImage ? '本地图片' : '本地预览，取 0.1s 处帧'}）`);
      } catch (err) {
        hint.textContent = `本地预览失败：${err.message}（上传后可用服务端预览）`;
      }
    }

    function resetForNewFile() {
      st.media = null; st.regions = []; st.pending = []; st.drag = null;
      drawing = false;
      $('#cardDetect').style.display = 'none';
      $('#uploadMsg').innerHTML = '';
      renderRegionList();
    }

    function setPreview(img, tag) {
      st.img = img;
      st.previewTag = tag || '';
      buildThumb();
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      $('#cardRegion').style.display = '';
      render();
      $('#stageHint').textContent =
        `${st.previewTag} · ${img.naturalWidth}×${img.naturalHeight} · 可直接拖拽画框，也可填百分比后回车`;
    }

    function imageFromFile(file) {
      return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片解码失败')); };
        img.src = url;
      });
    }

    function firstFrameFromVideo(file) {
      return new Promise((resolve) => {
        const url = URL.createObjectURL(file);
        const v = document.createElement('video');
        let done = false;
        const finish = (img) => {
          if (done) return;
          done = true;
          URL.revokeObjectURL(url);
          try { v.removeAttribute('src'); v.load(); } catch { /* 忽略 */ }
          resolve(img);
        };
        v.muted = true; v.playsInline = true; v.preload = 'auto';
        v.onloadeddata = () => { v.currentTime = Math.min(0.1, (v.duration || 1) * 0.1); };
        v.onseeked = () => {
          if (!v.videoWidth || !v.videoHeight) return finish(null);
          const c = document.createElement('canvas');
          c.width = v.videoWidth; c.height = v.videoHeight;
          c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
          const img = new Image();
          img.onload = () => finish(img);
          img.onerror = () => finish(null);
          img.src = c.toDataURL('image/jpeg', 0.92);
        };
        v.onerror = () => finish(null);
        setTimeout(() => finish(null), 8000);
        v.src = url;
        v.load();
      });
    }

    $('#btnUpload').onclick = async () => {
      const f = $('#fileRgb').files[0];
      const msg = $('#uploadMsg');
      msg.innerHTML = '';
      if (!f) { msg.innerHTML = '<div class="form-err">请先选择可见光文件</div>'; return; }

      const fd = new FormData();
      fd.append('file', f);
      const ir = $('#fileIr').files[0];
      if (ir) fd.append('ir_file', ir);

      const btn = $('#btnUpload');
      btn.disabled = true;
      btn.textContent = '上传中…（可以先画框）';
      try {
        const media = await api('/media', { method: 'POST', body: fd });
        st.media = media;
        msg.innerHTML = `<div class="form-ok">上传成功：${esc(media.original_name)}（${media.media_type}${media.width ? '，' + media.width + '×' + media.height : ''}${media.has_ir ? '，含红外' : ''}）</div>`;
        $('#cardRegion').style.display = '';
        $('#cardDetect').style.display = '';
        if (!st.img) {
          await loadPoster();
        } else {
          st.previewTag = `${media.original_name}（服务端已入库）`;
          $('#stageHint').textContent = `${st.previewTag} · ${st.img.naturalWidth}×${st.img.naturalHeight}`;
        }
        await refreshRegions();
        await flushPending();
      } catch (err) {
        msg.innerHTML = `<div class="form-err">上传失败：${esc(err.message)}</div>`;
      } finally {
        btn.disabled = false;
        btn.textContent = '上传';
      }
    };

    async function loadPoster() {
      try {
        const url = await blobUrl(`/media/${st.media.id}/poster`);
        await new Promise((resolve) => {
          const img = new Image();
          img.onload = () => { setPreview(img, `${st.media.original_name}（服务端预览）`); resolve(); };
          img.onerror = () => { $('#stageHint').textContent = '预览图加载失败'; resolve(); };
          img.src = url;
        });
      } catch (err) {
        $('#stageHint').textContent = '预览图加载失败：' + err.message;
      }
    }

    function buildThumb() {
      if (!st.img) return;
      const w = 160;
      const h = Math.max(1, Math.round((w * st.img.naturalHeight) / st.img.naturalWidth));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(st.img, 0, 0, w, h);
      st.thumb = c;
    }

    function rectLum(x1, y1, x2, y2) {
      const t = st.thumb;
      if (!t) return 128;
      const g = t.getContext('2d');
      const L = Math.min(x1, x2), R = Math.max(x1, x2);
      const T = Math.min(y1, y2), B = Math.max(y1, y2);
      const sx = Math.max(0, Math.floor(L * t.width));
      const sy = Math.max(0, Math.floor(T * t.height));
      const sw = Math.min(t.width - sx, Math.max(1, Math.ceil((R - L) * t.width)));
      const sh = Math.min(t.height - sy, Math.max(1, Math.ceil((B - T) * t.height)));
      if (sw <= 0 || sh <= 0) return 128;
      const d = g.getImageData(sx, sy, sw, sh).data;
      let sum = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) {
        sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        n += 1;
      }
      return n ? sum / n : 128;
    }

    function palette(kind, lum) {
      const bright = lum >= 140;
      if (kind === 'drag') {
        return bright
          ? { line: '#b91c1c', halo: 'rgba(255,255,255,.92)', text: '#7f1d1d', fill: 'rgba(0,0,0,.07)' }
          : { line: '#fca5a5', halo: 'rgba(0,0,0,.85)', text: '#fee2e2', fill: 'rgba(255,255,255,.08)' };
      }
      if (kind === 'pending') {
        return bright
          ? { line: '#0e7490', halo: 'rgba(255,255,255,.92)', text: '#155e75', fill: 'rgba(0,0,0,.05)' }
          : { line: '#67e8f9', halo: 'rgba(0,0,0,.85)', text: '#cffafe', fill: 'rgba(255,255,255,.06)' };
      }
      return bright
        ? { line: '#b45309', halo: 'rgba(255,255,255,.92)', text: '#7c2d12', fill: 'rgba(0,0,0,.05)' }
        : { line: '#fbbf24', halo: 'rgba(0,0,0,.85)', text: '#fef3c7', fill: 'rgba(255,255,255,.06)' };
    }

    function strokePoly(pts, W, H, lw, pal, dashed) {
      ctx.beginPath();
      ctx.moveTo(pts[0][0] * W, pts[0][1] * H);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0] * W, pts[i][1] * H);
      ctx.closePath();
      ctx.fillStyle = pal.fill;
      ctx.fill();
      if (dashed) ctx.setLineDash([8, 6]);
      ctx.lineWidth = lw * 3;
      ctx.strokeStyle = pal.halo;
      ctx.stroke();
      ctx.lineWidth = lw;
      ctx.strokeStyle = pal.line;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    function labelWithHalo(text, x, y, W, pal) {
      ctx.font = `${Math.max(13, Math.round(W / 60))}px ui-monospace, monospace`;
      ctx.lineWidth = Math.max(3, Math.round(W / 200));
      ctx.strokeStyle = pal.halo;
      ctx.strokeText(text, x, y);
      ctx.fillStyle = pal.text;
      ctx.fillText(text, x, y);
    }

    function render() {
      if (!st.img) return;
      const W = canvas.width, H = canvas.height;
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(st.img, 0, 0, W, H);
      const lw = Math.max(3, Math.round(W / 300));
      for (const r of st.regions) drawRegion(r, W, H, lw, 'saved');
      for (const r of st.pending) drawRegion(r, W, H, lw, 'pending');
      if (st.drag) {
        const r = dragRect();
        const pal = palette('drag', rectLum(r.x1, r.y1, r.x2, r.y2));
        strokePoly([[r.x1, r.y1], [r.x2, r.y1], [r.x2, r.y2], [r.x1, r.y2]], W, H, lw, pal, true);
        labelWithHalo(
          `x ${(r.x1 * 100).toFixed(1)}%  y ${(r.y1 * 100).toFixed(1)}%  ` +
          `w ${((r.x2 - r.x1) * 100).toFixed(1)}%  h ${((r.y2 - r.y1) * 100).toFixed(1)}%`,
          r.x1 * W + lw * 2, Math.max(20, r.y1 * H - lw * 2), W, pal
        );
      }
    }

    function drawRegion(r, W, H, lw, kind) {
      const pts = r.points;
      if (!pts || pts.length < 3) return;
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const pal = palette(kind, rectLum(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)));
      strokePoly(pts, W, H, lw, pal, kind === 'pending');
      labelWithHalo(r.name || '区域', pts[0][0] * W + lw * 2, pts[0][1] * H + Math.max(20, W / 40), W, pal);
    }

    function numVal(sel) {
      const v = parseFloat($(sel).value);
      return Number.isFinite(v) ? v : NaN;
    }

    function readRectPct() {
      let x = numVal('#rx'), y = numVal('#ry'), w = numVal('#rw'), h = numVal('#rh');
      if ([x, y, w, h].some(Number.isNaN)) return null;
      if (w <= 0 || h <= 0) return null;
      x = clamp(x, 0, 100); y = clamp(y, 0, 100);
      w = clamp(w, 0.5, 100 - x); h = clamp(h, 0.5, 100 - y);
      return { x, y, w, h };
    }

    function applyNumbers() {
      const r = readRectPct();
      if (!r) { toast('请填写有效的 左/上/宽/高（百分比）', true); return false; }
      st.drag = { x1: r.x / 100, y1: r.y / 100, x2: (r.x + r.w) / 100, y2: (r.y + r.h) / 100 };
      updateButtons();
      render();
      return true;
    }

    function syncNums() {
      const r = dragRect();
      if (!r) return;
      const p = (v) => (Math.round(v * 1000) / 10).toFixed(1);
      $('#rx').value = p(r.x1);
      $('#ry').value = p(r.y1);
      $('#rw').value = p(r.x2 - r.x1);
      $('#rh').value = p(r.y2 - r.y1);
    }

    $('#btnApplyNums').onclick = () => applyNumbers();
    ['#rx', '#ry', '#rw', '#rh'].forEach((sel) => {
      $(sel).addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter') return;
        ev.preventDefault();
        if (ev.ctrlKey || ev.metaKey) saveCurrentRegion();
        else applyNumbers();
      });
    });

    function norm(ev) {
      const r = canvas.getBoundingClientRect();
      return {
        x: Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)),
        y: Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)),
      };
    }

    function dragRect() {
      if (!st.drag) return null;
      return {
        x1: Math.min(st.drag.x1, st.drag.x2), y1: Math.min(st.drag.y1, st.drag.y2),
        x2: Math.max(st.drag.x1, st.drag.x2), y2: Math.max(st.drag.y1, st.drag.y2),
      };
    }

    const valid = (r) => !!r && (r.x2 - r.x1) >= MIN_SIZE && (r.y2 - r.y1) >= MIN_SIZE;

    function updateButtons() {
      $('#btnSaveRegion').disabled = !valid(dragRect());
      $('#btnClearDrag').disabled = !st.drag;
    }

    canvas.addEventListener('mousedown', (ev) => {
      if (!st.img || ev.button !== 0) return;
      ev.preventDefault();
      const p = norm(ev);
      st.drag = { x1: p.x, y1: p.y, x2: p.x, y2: p.y };
      drawing = true;
      updateButtons();
      render();
    });

    canvas.addEventListener('mousemove', (ev) => {
      if (!drawing || !st.drag) return;
      const p = norm(ev);
      st.drag.x2 = p.x;
      st.drag.y2 = p.y;
      updateButtons();
      render();
    });

    function endDrag() {
      if (!drawing) return;
      drawing = false;
      if (!valid(dragRect())) { st.drag = null; updateButtons(); }
      else { syncNums(); }
      render();
    }
    canvas.addEventListener('mouseup', endDrag);
    window.addEventListener('mouseup', endDrag);

    $('#btnClearDrag').onclick = () => {
      st.drag = null; drawing = false; updateButtons(); render();
    };

    async function saveCurrentRegion() {
      const r = dragRect();
      if (!valid(r)) { toast('请先在画面拖出框，或填写百分比后按回车', true); return; }
      const pts = [[r.x1, r.y1], [r.x2, r.y1], [r.x2, r.y2], [r.x1, r.y2]]
        .map((p) => [+p[0].toFixed(5), +p[1].toFixed(5)]);
      const region = { name: `区域${st.regions.length + st.pending.length + 1}`, shape_type: 'rect', points: pts };
      if (!st.media) {
        st.pending.push(region);
        st.drag = null; updateButtons(); render(); renderRegionList();
        toast('已暂存（区域会在上传完成后自动保存）');
        return;
      }
      try {
        const saved = await api('/regions', { method: 'POST', body: { media_id: st.media.id, ...region } });
        toast(`区域 #${saved.id} 已保存`);
        st.drag = null; updateButtons();
        await refreshRegions();
      } catch (err) {
        toast('保存区域失败：' + err.message, true);
      }
    }

    $('#btnSaveRegion').onclick = saveCurrentRegion;

    async function flushPending() {
      if (!st.media || !st.pending.length) return;
      const list = st.pending.splice(0);
      for (const r of list) {
        try {
          await api('/regions', { method: 'POST', body: { media_id: st.media.id, ...r } });
        } catch (err) {
          st.pending.push(r);
          toast(`区域「${r.name}」自动保存失败：${err.message}`, true);
        }
      }
      await refreshRegions();
    }

    async function refreshRegions() {
      st.regions = st.media ? await api('/regions?media_id=' + st.media.id) : [];
      renderRegionList();
      render();
    }

    function renderRegionList() {
      const box = $('#regionList');
      const parts = [];
      for (const x of st.regions) parts.push(`#${x.id} ${esc(x.name)}（${x.shape_type}，${x.points.length} 点）`);
      for (const x of st.pending) parts.push(`<span style="color:#0e7490">${esc(x.name)}（待上传后保存）</span>`);
      box.innerHTML = parts.length ? parts.join('<br>') : '尚未创建区域（没有区域就不会产生侵入告警）';
    }

    $('#btnDetect').onclick = async () => {
      if (!st.media) return;
      const btn = $('#btnDetect');
      const msg = $('#detectMsg');
      msg.innerHTML = '';
      btn.disabled = true;
      btn.textContent = '检测中…';
      try {
        const task = await api('/detect-tasks', { method: 'POST', body: { media_id: st.media.id, requested_mode: $('#mode').value } });
        location.href = `task.html?id=${task.id}`;
      } catch (err) {
        msg.innerHTML = `<div class="form-err">检测失败：${esc(err.message)}</div>`;
        btn.disabled = false;
        btn.textContent = '开始检测';
      }
    };
  })();
}

/* ===================== 报警情况 ===================== */
function initAlerts() {
  (async function () {
    const box = $('#alertsBox');
    const filter = $('#alertFilter');

    async function load() {
      box.innerHTML = '<div class="card"><div class="empty">加载中…</div></div>';
      const status = filter.value;
      try {
        const page = await api(`/alerts?page=1&page_size=60${status ? '&status=' + status : ''}`);
        if (!page.items.length) {
          box.innerHTML = '<div class="card"><div class="empty">暂无报警记录。</div></div>';
          return;
        }
        // 先为每条报警所属任务取全部检测框，重建该任务的完整轨迹分布。
        // 同一 task 只请求一次；轨迹坐标保持归一化，后面按原视频宽高比绘制。
        const taskIds = [...new Set(page.items.map((a) => a.task_id))];
        const tracksByTask = new Map();
        await Promise.all(taskIds.map(async (taskId) => {
          try {
            const dets = await api(`/detect-tasks/${taskId}/detections`);
            tracksByTask.set(taskId, buildAlertTracks(dets));
          } catch {
            tracksByTask.set(taskId, []);
          }
        }));
        for (const a of page.items) a._tracks = tracksByTask.get(a.task_id) || [];

        box.innerHTML = `<div class="gallery">${page.items.map(cardHtml).join('')}</div>`;
        const alertById = new Map(page.items.map((a) => [a.id, a]));

        $$('.thumb-card', box).forEach((card) => {
          card.onclick = (e) => {
            if (e.target.closest('[data-confirm]')) return;
            location.href = `task.html?id=${card.dataset.task}&frame=${card.dataset.frame}`;
          };
        });

        $$('[data-confirm]', box).forEach((btn) => {
          btn.onclick = async (e) => {
            e.stopPropagation();
            btn.disabled = true;
            try {
              const res = await api(`/alerts/${btn.dataset.confirm}/confirm`, { method: 'POST' });
              const alert = alertById.get(Number(btn.dataset.confirm));
              if (alert) alert.status = (res && res.status) || 'confirmed';
              const card = btn.closest('.thumb-card');
              const row = btn.closest('.row2');
              if (row) row.innerHTML = '<span class="tag ok">已确认</span>';
              toast('已确认');
              // 原地更新卡片；不重拉列表/缩略图/轨迹，避免页面闪动和滚动位置丢失。
              // 只有当前筛选是“未确认”时，确认后的卡片才从列表中移除。
              if (filter.value === 'unconfirmed' && card) {
                card.remove();
                if (!box.querySelector('.thumb-card')) {
                  box.innerHTML = '<div class="card"><div class="empty">暂无未确认报警。</div></div>';
                }
              }
            } catch (err) {
              toast(err.message, true);
              btn.disabled = false;
            }
          };
        });

        $$('.thumb', box).forEach(async (el) => {
          const src = el.dataset.src;
          if (!src) { el.innerHTML = '<span class="ph">无截图</span>'; return; }
          try {
            const url = await blobUrl(src);
            const img = await new Promise((resolve, reject) => {
              const im = new Image();
              im.onload = () => resolve(im);
              im.onerror = () => reject(new Error('图片解码失败'));
              im.src = url;
            });
            const card = el.closest('.thumb-card');
            const alert = alertById.get(Number(card && card.dataset.alert));
            el.innerHTML = `<canvas class="thumb-canvas" aria-label="报警帧（含警戒区域与检测框）"></canvas>`;
            const cv = el.querySelector('canvas');
            drawAlertThumb(cv, img, alert);
          } catch {
            el.innerHTML = '<span class="ph">截图加载失败</span>';
          }
        });
      } catch (err) {
        box.innerHTML = `<div class="card"><div class="empty">加载失败：${esc(err.message)}</div></div>`;
      }
    }

    /** 用任务的全部 detections 重建所有 track 段（含断帧 / 状态回退切段）。 */
    function buildAlertTracks(dets) {
      const segments = [];
      const active = new Map();
      const sorted = [...(dets || [])].sort((a, b) => a.frame_index - b.frame_index);
      for (const d of sorted) {
        if (d.track_id == null) continue;
        const tid = Number(d.track_id);
        const state = d.track_state || '';
        let seg = active.get(tid);
        const reset = !seg ||
          d.frame_index - seg.lastFrame > 4 ||
          ((seg.lastState === 'confirmed' || seg.lastState === 'static') && state === 'tentative');
        if (reset) {
          seg = { track_id: tid, points: [], frames: [], lastFrame: -1, lastState: '' };
          segments.push(seg);
          active.set(tid, seg);
        }
        seg.points.push([(d.x1 + d.x2) / 2, (d.y1 + d.y2) / 2]);
        seg.frames.push(d.frame_index);
        seg.lastFrame = d.frame_index;
        seg.lastState = state;
      }
      return segments.filter((s) => s.points.length >= 2);
    }

    function cardHtml(a) {
      return `
        <div class="thumb-card" data-task="${a.task_id}" data-frame="${a.frame_index}" data-alert="${a.id}">
          <div class="thumb" data-src="${a.snapshot_url || ''}">
            <span class="ph">加载缩略图…</span>
          </div>
          ${a.track_id != null && ((a._tracks && a._tracks.length) || (Array.isArray(a.track_points) && a.track_points.length >= 2)) ? `
          <div class="thumb-track">
            <div class="thumb-track-head">
              <span class="track-label"><span class="track-dot"></span>轨迹分布</span>
              <span>全部 ${(a._tracks && a._tracks.length) || 1} 条 · 当前轨迹 ${a.track_id}</span>
            </div>
            ${buildTrackMapSvg(a)}
            <div class="thumb-track-legend">
              <span><i class="leg-hollow"></i>起点</span>
              <span><i class="leg-bead"></i>时间珠</span>
              <span class="leg-arrow">→</span>
              <span><img class="leg-pin" src="assets/round-pushpin.svg" alt="">报警点</span>
            </div>
          </div>` : ''}
          <div class="info">
            <div class="t1">
              <span>${esc(a.media_name || '媒体 ' + a.media_id)}</span>
              <span>帧 ${a.frame_index}</span>
            </div>
            <div class="t2">${fmtTime(a.first_seen_at)}</div>
            <div class="t1" style="margin-top:4px">
              <span>分数 ${a.score_max.toFixed(3)}</span>
              <span>×${a.occurrence_count}</span>
            </div>
            <div class="row2">
              ${a.status === 'confirmed'
                ? '<span class="tag ok">已确认</span>'
                : '<span class="tag warn">未确认</span>'}
              ${a.status === 'confirmed'
                ? ''
                : `<button class="btn sm" data-confirm="${a.id}">确认</button>`}
            </div>
          </div>
        </div>`;
    }

    /** 在缩略图画上警戒区域和触发该告警的检测框（全部使用归一化坐标）。 */
    function drawAlertThumb(cv, img, a) {
      if (!cv || !img) return;
      const W = img.naturalWidth || 640;
      const H = img.naturalHeight || 512;
      cv.width = W;
      cv.height = H;
      const ctx = cv.getContext('2d');
      ctx.drawImage(img, 0, 0, W, H);

      // 警戒区域：rect 的 points 也是 4 个角，统一按多边形画。
      const pts = a && a.region_points;
      if (Array.isArray(pts) && pts.length >= 3) {
        ctx.save();
        ctx.beginPath();
        pts.forEach((p, i) => {
          const x = Number(p[0]) * W;
          const y = Number(p[1]) * H;
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.closePath();
        ctx.fillStyle = 'rgba(255, 170, 0, 0.16)';
        ctx.fill();
        ctx.strokeStyle = '#ffb020';
        ctx.lineWidth = Math.max(3, Math.round(W / 180));
        ctx.lineJoin = 'round';
        ctx.stroke();
        if (a.region_name) {
          const fs = Math.max(13, Math.round(W / 38));
          ctx.font = `700 ${fs}px MapleMono, ui-monospace, monospace`;
          ctx.textBaseline = 'top';
          const label = String(a.region_name);
          const tw = ctx.measureText(label).width;
          const lx = Math.max(0, Math.min(W - tw - 8, Number(pts[0][0]) * W));
          const ly = Math.max(0, Math.min(H - fs - 8, Number(pts[0][1]) * H));
          ctx.fillStyle = 'rgba(180, 100, 0, 0.90)';
          ctx.fillRect(lx, ly, tw + 8, fs + 6);
          ctx.fillStyle = '#fff';
          ctx.fillText(label, lx + 4, ly + 3);
        }
        ctx.restore();
      }

      // 无人机识别框：用告警触发检测，若后端未提供则跳过。
      const b = a && a.bbox;
      let box = null;
      if (Array.isArray(b) && b.length === 4) {
        const x = Math.max(0, Number(b[0]) * W);
        const y = Math.max(0, Number(b[1]) * H);
        const x2 = Math.min(W, Number(b[2]) * W);
        const y2 = Math.min(H, Number(b[3]) * H);
        box = { x, y, x2, y2 };
        const bw = Math.max(1, x2 - x);
        const bh = Math.max(1, y2 - y);
        ctx.save();
        ctx.fillStyle = 'rgba(255, 45, 45, 0.12)';
        ctx.fillRect(x, y, bw, bh);
        ctx.strokeStyle = '#ff3b30';
        ctx.lineWidth = Math.max(3, Math.round(W / 160));
        ctx.strokeRect(x, y, bw, bh);
        const fs = Math.max(13, Math.round(W / 38));
        const label = a.bbox_score != null ? Number(a.bbox_score).toFixed(2) : '目标';
        ctx.font = `700 ${fs}px MapleMono, ui-monospace, monospace`;
        ctx.textBaseline = 'top';
        const tw = ctx.measureText(label).width;
        const lx = Math.max(0, Math.min(W - tw - 8, x));
        const ly = Math.max(0, y - fs - 8);
        ctx.fillStyle = 'rgba(220, 38, 38, 0.94)';
        ctx.fillRect(lx, ly, tw + 8, fs + 6);
        ctx.fillStyle = '#fff';
        ctx.fillText(label, lx + 4, ly + 3);
        ctx.restore();
      }

      // 无人机在缩略图里只有几个像素，而且检测框/分数标签会遮住本体。
      // 在左上角加一个「无遮挡原图裁剪」的放大窗，并用红线连回检测框。
      if (box) {
        const bw = Math.max(1, box.x2 - box.x);
        const bh = Math.max(1, box.y2 - box.y);
        const iw = Math.round(W * 0.29);
        const ih = Math.round(H * 0.24);
        const ix = Math.round(W * 0.018);
        const iy = Math.round(H * 0.022);
        const radius = Math.max(8, Math.round(iw * 0.075));

        // 裁剪窗口：目标居中，留出上下文；比例跟随放大窗，避免拉伸。
        let cw = Math.max(bw * 1.6, W * 0.09);
        let ch = Math.max(bh * 1.6, H * 0.08);
        const aspect = iw / ih;
        if (cw / ch > aspect) ch = cw / aspect; else cw = ch * aspect;
        cw = Math.min(cw, W);
        ch = Math.min(ch, H);
        const cx = (box.x + box.x2) / 2;
        const cy = (box.y + box.y2) / 2;
        const sx = Math.max(0, Math.min(W - cw, cx - cw / 2));
        const sy = Math.max(0, Math.min(H - ch, cy - ch / 2));
        const zoom = iw / cw;

        // 连接线：放大窗右下角 → 原检测框左上角。
        ctx.save();
        ctx.strokeStyle = '#ff3b30';
        ctx.lineWidth = Math.max(2.5, Math.round(W / 220));
        ctx.beginPath();
        ctx.moveTo(ix + iw, iy + ih * 0.78);
        ctx.lineTo(box.x, box.y);
        ctx.stroke();

        // 圆角裁剪放大窗；只画原图，不带区域/检测框，避免再次遮挡无人机。
        ctx.beginPath();
        ctx.moveTo(ix + radius, iy);
        ctx.arcTo(ix + iw, iy, ix + iw, iy + ih, radius);
        ctx.arcTo(ix + iw, iy + ih, ix, iy + ih, radius);
        ctx.arcTo(ix, iy + ih, ix, iy, radius);
        ctx.arcTo(ix, iy, ix + iw, iy, radius);
        ctx.closePath();
        ctx.save();
        ctx.clip();
        ctx.fillStyle = '#000';
        ctx.fillRect(ix, iy, iw, ih);
        ctx.drawImage(img, sx, sy, cw, ch, ix, iy, iw, ih);
        ctx.restore();

        // 红色圆角边框。
        ctx.strokeStyle = '#ff3b30';
        ctx.lineWidth = Math.max(3, Math.round(W / 160));
        ctx.stroke();

        // 放大倍数小标签。
        const fs = Math.max(12, Math.round(W / 46));
        const tag = `${zoom.toFixed(1)}×`;
        ctx.font = `700 ${fs}px MapleMono, ui-monospace, monospace`;
        ctx.textBaseline = 'bottom';
        const tw = ctx.measureText(tag).width;
        const tx = Math.min(ix + iw - tw - 8, Math.max(ix + 6, box.x - 2));
        const ty = iy + ih - 6;
        ctx.fillStyle = 'rgba(180, 28, 28, 0.90)';
        ctx.fillRect(tx - 3, ty - fs - 3, tw + 8, fs + 7);
        ctx.fillStyle = '#fff';
        ctx.fillText(tag, tx + 1, ty);
        ctx.restore();

        // 重新描一次检测框，保证原框和放大窗的关系清楚。
        ctx.save();
        ctx.strokeStyle = '#ff3b30';
        ctx.lineWidth = Math.max(3, Math.round(W / 160));
        ctx.strokeRect(box.x, box.y, bw, bh);
        ctx.restore();
      }
    }

    /**
     * 缩略图下方独立轨迹地图：
     * - 画全部轨迹（灰色淡线）；
     * - 当前报警轨迹用红色突出：告警帧之前实色、之后淡色；
     * - 红色框 + 白圈红点标出当前报警位置；
     * - 画布宽高比 = 原视频宽高比，坐标按完整画面归一化映射，不做路径包围盒拉伸。
     */
    // 非当前轨迹的高饱和配色（避开红色，让当前报警轨迹的红色更突出）
    const TRACK_PALETTE = [
      '#0891b2', '#7c3aed', '#ca8a04', '#059669', '#db2777', '#2563eb',
      '#65a30d', '#c2410c', '#0d9488', '#9333ea', '#0369a1', '#a21caf',
    ];

    function svgPathD(pts, W, H) {
      return pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${(Number(p[0]) * W).toFixed(2)},${(Number(p[1]) * H).toFixed(2)}`).join(' ');
    }

    /**
     * 轨迹起始方向指示：不把箭头压在线上，而是在轨迹起点旁另起一条
     * 短虚线 + 空心箭头；只在第一小段显示。自动选择离其他轨迹更远的一侧。
     */
    function svgDirectionGuide(pts, W, H, obstacles) {
      if (!pts || pts.length < 2) return '';
      const xy = (p) => ({ x: Number(p[0]) * W, y: Number(p[1]) * H });
      const p0 = xy(pts[0]);
      const k = Math.min(pts.length - 1, 4);
      const pk = xy(pts[k]);
      let ux = pk.x - p0.x, uy = pk.y - p0.y;
      let uLen = Math.hypot(ux, uy);
      if (uLen < 0.5) {
        const pn = xy(pts[pts.length - 1]);
        ux = pn.x - p0.x; uy = pn.y - p0.y;
        uLen = Math.hypot(ux, uy);
      }
      if (uLen < 0.5) return '';
      ux /= uLen; uy /= uLen;
      const nx = -uy, ny = ux;
      const off = Math.max(9, W * 0.045);
      const guideLen = Math.max(W * 0.075, Math.min(W * 0.16, uLen * 1.15));
      const margin = 10;
      const clearance = (sx, sy, ex, ey) => {
        let best = Infinity;
        for (let t = 0; t <= 6; t++) {
          const x = sx + (ex - sx) * t / 6;
          const y = sy + (ey - sy) * t / 6;
          for (const p of obstacles || []) {
            const d = Math.hypot(Number(p[0]) * W - x, Number(p[1]) * H - y);
            if (d < best) best = d;
          }
        }
        return best;
      };
      let chosen = null;
      for (const side of [1, -1]) {
        const sx = p0.x + nx * off * side;
        const sy = p0.y + ny * off * side;
        const ex = sx + ux * guideLen;
        const ey = sy + uy * guideLen;
        const inside = sx >= margin && sy >= margin && ex <= W - margin && ey <= H - margin;
        const score = (inside ? 100000 : 0) + clearance(sx, sy, ex, ey);
        if (!chosen || score > chosen.score) chosen = { sx, sy, ex, ey, score };
      }
      if (!chosen) return '';
      const { sx, sy, ex, ey } = chosen;
      // 空心箭头（两条短线组成的 V 形），与轨迹线脱开
      const size = Math.max(8, W * 0.022);
      const a1x = ex - ux * size + nx * size * 0.55;
      const a1y = ey - uy * size + ny * size * 0.55;
      const a2x = ex - ux * size - nx * size * 0.55;
      const a2y = ey - uy * size - ny * size * 0.55;
      const f = (v) => v.toFixed(2);
      return `<g class="track-dir-guide" aria-label="轨迹起始方向">` +
        `<line x1="${f(sx)}" y1="${f(sy)}" x2="${f(ex)}" y2="${f(ey)}" stroke="#ef4444" stroke-width="1.5" stroke-dasharray="7 5" stroke-linecap="round" vector-effect="non-scaling-stroke"/>` +
        `<path d="M ${f(a1x)} ${f(a1y)} L ${f(ex)} ${f(ey)} L ${f(a2x)} ${f(a2y)}" fill="none" stroke="#ef4444" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>` +
        `</g>`;
    }

    /**
     * 矢量 SVG 轨迹地图（替代低分辨率 canvas）：
     * - viewBox 直接使用原视频宽高，完整画面归一化映射，几何方位不拉伸；
     * - 所有轨迹高饱和彩色，当前报警轨迹红色加粗 + 柔光底；
     * - 方向箭头、报警点均为矢量，浏览器任意缩放/高分屏下都清晰；
     * - 不画红色报警框。
     */
    function buildTrackMapSvg(a) {
      if (!a) return '';
      const all = Array.isArray(a._tracks) ? a._tracks.map((s) => ({
        track_id: s.track_id,
        points: s.points,
        frames: s.frames || [],
      })) : [];
      let cur = null;
      for (const s of all) {
        if (s.track_id !== Number(a.track_id)) continue;
        if (!s.frames.length || (s.frames[0] <= a.frame_index && a.frame_index <= s.frames[s.frames.length - 1])) {
          cur = s;
          break;
        }
      }
      // 任务轨迹拉取失败时，退回到后端单条 track_points，至少保留当前轨迹。
      if (!cur && Array.isArray(a.track_points) && a.track_points.length >= 2) {
        cur = { track_id: a.track_id, points: a.track_points, frames: [] };
        all.push(cur);
      }
      if (!cur && !all.length) return '';

      const W = Number(a.media_width) || 640;
      const H = Number(a.media_height) || 512;
      // 报警点图钉素材的几何参数（36×36，针尖在 18,35；保持竖直、不倾斜）
      const iconSize = Math.max(38, W * 0.068);
      const iconS = iconSize / 36;
      const iconTilt = 0;
      const iconHeadR = 8 * iconS;
      const iconHeadDist = 27 * iconS;
      const iconNeedleLen = 19 * iconS;
      const iconNeedleR = 4.2 * iconS;
      const beadBlurId = `bead-blur-${a.id ?? 'alert'}`;
      const parts = [];
      parts.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="#eef3f8"/>`);
      parts.push(`<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" fill="none" stroke="rgba(100,116,139,.45)" stroke-width="1" vector-effect="non-scaling-stroke"/>`);

      // 1) 其他轨迹：高饱和分轨迹配色 + 箭头
      for (const s of all) {
        if (s === cur || !s.points || s.points.length < 2) continue;
        const color = TRACK_PALETTE[(Number(s.track_id) - 1 + TRACK_PALETTE.length) % TRACK_PALETTE.length];
        parts.push(`<path d="${svgPathD(s.points, W, H)}" fill="none" stroke="${color}" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" opacity="0.82" vector-effect="non-scaling-stroke"/>`);
      }

      // 2) 当前报警轨迹：整条淡红 + 告警帧之前实红；红色柔光只做低透明度宽描边，不模糊
      if (cur) {
        const pts = cur.points || [];
        const frames = cur.frames || [];
        if (pts.length >= 2) {
          parts.push(`<path d="${svgPathD(pts, W, H)}" fill="none" stroke="rgba(239,68,68,.25)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`);
          let upto = pts.length - 1;
          if (frames.length) {
            upto = frames.findIndex((f) => f >= a.frame_index);
            if (upto < 0) upto = frames.length - 1;
          }
          const pre = pts.slice(0, upto + 1);
          if (pre.length >= 2) {
            parts.push(`<path d="${svgPathD(pre, W, H)}" fill="none" stroke="#ef4444" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`);
            // 时间珠与图钉素材（圆头/针杆）重合时，将珠子虚化并降低透明度。
            const alertTipPt = pts[upto] || pts[pts.length - 1];
            const alertTip = { x: Number(alertTipPt[0]) * W, y: Number(alertTipPt[1]) * H };
            const iconHeadCx = alertTip.x + Math.sin(iconTilt) * iconHeadDist;
            const iconHeadCy = alertTip.y - Math.cos(iconTilt) * iconHeadDist;
            const needleEndX = alertTip.x + Math.sin(iconTilt) * iconNeedleLen;
            const needleEndY = alertTip.y - Math.cos(iconTilt) * iconNeedleLen;
            const beadOverlapsIcon = (bx, by, br) => {
              if (Math.hypot(bx - iconHeadCx, by - iconHeadCy) <= iconHeadR + br + 1.2) return true;
              const vx = needleEndX - alertTip.x, vy = needleEndY - alertTip.y;
              const wx = bx - alertTip.x, wy = by - alertTip.y;
              const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / Math.max(1, vx * vx + vy * vy)));
              const nx = alertTip.x + vx * t, ny = alertTip.y + vy * t;
              return Math.hypot(bx - nx, by - ny) <= iconNeedleR + br + 1.2;
            };
            parts.push(`<defs><filter id="${beadBlurId}" x="-150%" y="-150%" width="400%" height="400%"><feGaussianBlur stdDeviation="3.2"/></filter></defs>`);
            // B+C：起点空心圆 + 沿当前轨迹最多 3~4 个时间珠；卡片内不再画箭头或虚线。
            const sp = pre[0];
            const sx = Number(sp[0]) * W, sy = Number(sp[1]) * H;
            const sr = Math.max(7, W * 0.012);
            if (beadOverlapsIcon(sx, sy, sr)) {
              // 起点空心圆被针头盖住时同样虚化，避免和针头叠成双层圆环。
              parts.push(`<circle cx="${sx.toFixed(2)}" cy="${sy.toFixed(2)}" r="${sr.toFixed(2)}" fill="#ef4444" fill-opacity=".22" filter="url(#${beadBlurId})"/>`);
            } else {
              parts.push(`<circle cx="${sx.toFixed(2)}" cy="${sy.toFixed(2)}" r="${sr.toFixed(2)}" fill="#fff" stroke="#ef4444" stroke-width="1.8" vector-effect="non-scaling-stroke"/>`);
            }
            const step = Math.max(1, Math.ceil((pts.length - 1) / 4));
            for (let bi = step; bi < pts.length - 1; bi += step) {
              const bp = pts[bi];
              const t = bi / Math.max(1, pts.length - 1);
              const strong = bi <= upto;
              const bx = Number(bp[0]) * W, by = Number(bp[1]) * H;
              const br = Math.max(5.5, W * (0.0085 + 0.0035 * t));
              if (beadOverlapsIcon(bx, by, br)) {
                parts.push(`<circle cx="${bx.toFixed(2)}" cy="${by.toFixed(2)}" r="${br.toFixed(2)}" fill="#ef4444" fill-opacity=".28" filter="url(#${beadBlurId})"/>`);
              } else {
                parts.push(`<circle cx="${bx.toFixed(2)}" cy="${by.toFixed(2)}" r="${br.toFixed(2)}" fill="#ef4444" fill-opacity="${strong ? '.95' : '.55'}" stroke="#fff" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`);
              }
            }
          }
        }
      }

      // 3) 报警点标记（白圈 + 红点）；不画红色报警框
      let pi = (cur && cur.points) ? cur.points.length - 1 : -1;
      if (cur && cur.frames && cur.frames.length) {
        const k = cur.frames.findIndex((f) => f >= a.frame_index);
        if (k >= 0) pi = k;
      }
      const pt = (cur && cur.points && pi >= 0) ? cur.points[pi] : null;
      const mx = pt ? Number(pt[0]) * W : (Array.isArray(a.bbox) ? ((Number(a.bbox[0]) + Number(a.bbox[2])) / 2) * W : null);
      const my = pt ? Number(pt[1]) * H : (Array.isArray(a.bbox) ? ((Number(a.bbox[1]) + Number(a.bbox[3])) / 2) * H : null);
      if (mx != null && my != null) {
        // 报警点使用 Twemoji 圆头图钉素材（U+1F4CD，细脚针头），不再手绘。
        // 素材 36×36，针尖在 (18,35)；针尖精确对齐到报警点，保持竖直不歪。
        // 整体 opacity 0.8，底下轨迹仍可见；与图钉相交的时间珠会虚化。
        const ix = mx - iconSize * 0.5;
        const iy = my - iconSize * (35 / 36);
        const f = (v) => v.toFixed(2);
        parts.push(`<g><title>当前报警位置</title>` +
          `<image href="assets/round-pushpin.svg?v=1" x="${f(ix)}" y="${f(iy)}" width="${iconSize.toFixed(2)}" height="${iconSize.toFixed(2)}" opacity="0.8" preserveAspectRatio="xMidYMid meet"/></g>`);
      }

      return `<svg class="track-map" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="全部轨迹分布，当前轨迹 ${a.track_id}" style="aspect-ratio:${W} / ${H}" xmlns="http://www.w3.org/2000/svg">${parts.join('')}</svg>`;
    }

    $('#refreshAlerts').onclick = load;
    filter.onchange = load;
    await load();
  })();
}

/* ===================== 检测任务（无限滚动） ===================== */
function initTasks() {
  (async function () {
    const box = $('#tasksBox');
    const state = { page: 1, pageSize: 20, total: 0, items: [], selected: new Set(), loading: false };
    let observer = null;

    function fmtBytes(n) {
      if (n == null || Number.isNaN(Number(n))) return '—';
      const v = Number(n);
      if (v < 1024) return v + ' B';
      if (v < 1024 ** 2) return (v / 1024).toFixed(1) + ' KB';
      if (v < 1024 ** 3) return (v / 1024 ** 2).toFixed(1) + ' MB';
      return (v / 1024 ** 3).toFixed(2) + ' GB';
    }

    function readFilters() {
      return {
        status: $('#fStatus').value,
        mode: $('#fMode').value,
        q: $('#fQ').value.trim(),
        from: $('#fFrom').value,
        to: $('#fTo').value,
      };
    }

    function buildUrl(page) {
      const f = readFilters();
      const p = new URLSearchParams({ page, page_size: state.pageSize });
      if (f.status) p.set('status', f.status);
      if (f.mode) p.set('requested_mode', f.mode);
      if (f.q) p.set('q', f.q);
      if (f.from) p.set('created_from', `${f.from}T00:00:00`);
      if (f.to) p.set('created_to', `${f.to}T23:59:59`);
      return `/detect-tasks?${p.toString()}`;
    }

    function syncBulk() {
      const btn = $('#bulkDelete');
      if (!btn) return;
      const n = state.selected.size;
      btn.disabled = n === 0;
      btn.textContent = n ? `删除选中（${n}）` : '删除选中';
    }

    function showConfirm({ title, lines, okText = '确定删除' }) {
      return new Promise((resolve) => {
        const mask = document.createElement('div');
        mask.className = 'modal-mask';
        mask.innerHTML = `
          <div class="modal" role="dialog" aria-modal="true">
            <h3>${esc(title)}</h3>
            <div class="modal-body">${lines.map((l) => `<p>${esc(l)}</p>`).join('')}</div>
            <div class="modal-btns">
              <button class="btn sm" data-act="cancel">取消</button>
              <button class="btn sm danger" data-act="ok">${esc(okText)}</button>
            </div>
          </div>`;
        document.body.appendChild(mask);
        let closed = false;
        function finish(v) {
          if (closed) return;
          closed = true;
          document.removeEventListener('keydown', onKey);
          mask.remove();
          resolve(v);
        }
        function onKey(e) { if (e.key === 'Escape') finish(false); }
        document.addEventListener('keydown', onKey);
        mask.addEventListener('click', (e) => { if (e.target === mask) finish(false); });
        mask.querySelector('[data-act="cancel"]').onclick = () => finish(false);
        mask.querySelector('[data-act="ok"]').onclick = () => finish(true);
      });
    }

    async function load() {
      state.page = 1;
      state.items = [];
      state.selected.clear();
      box.innerHTML = '<div class="empty">加载中…</div>';
      try {
        const page = await api(buildUrl(1));
        state.items = page.items || [];
        state.total = page.total || 0;
        render();
      } catch (err) {
        box.innerHTML = `<div class="empty">加载失败：${esc(err.message)}</div>`;
      }
    }

    async function loadMore() {
      if (state.loading || state.items.length >= state.total) return;
      state.loading = true;
      try {
        const page = await api(buildUrl(state.page + 1));
        state.page += 1;
        state.items = state.items.concat(page.items || []);
        state.total = page.total || state.total;
        render();
      } catch (err) {
        toast('加载更多失败：' + err.message, true);
      } finally {
        state.loading = false;
      }
    }

    function rowHtml(t) {
      const m = t.media || {};
      const res = m.width && m.height ? `${m.width}×${m.height}` : '—';
      const fps = m.fps != null ? `${Number(m.fps).toFixed(1)} fps` : '—';
      const frames = m.total_frames != null ? m.total_frames : '—';
      const dur = m.duration_ms != null ? fmtDuration(m.duration_ms) : '—';
      const mode = `${t.requested_mode}${t.actual_mode && t.actual_mode !== t.requested_mode ? ' → ' + t.actual_mode : ''}`;
      const running = t.status === 'running' || t.status === 'pending';
      return `<tr data-id="${t.id}">
        <td><input type="checkbox" class="rowchk" data-id="${t.id}" ${state.selected.has(t.id) ? 'checked' : ''} /></td>
        <td class="mono">${t.id}</td>
        <td class="name" title="${esc(m.original_name || '')}">${esc(m.original_name || '(未知媒体)')}</td>
        <td class="mono">${fmtBytes(m.size_bytes)}</td>
        <td class="mono">${res}</td>
        <td class="mono">${fps}</td>
        <td class="mono">${frames}</td>
        <td class="mono">${dur}</td>
        <td class="mono">${mode}</td>
        <td>${statusTag(t.status)}</td>
        <td class="mono">${t.frames_processed}</td>
        <td class="mono">${t.elapsed_ms != null ? t.elapsed_ms + ' ms' : '—'}</td>
        <td class="mono">${fmtTime(t.created_at)}</td>
        <td class="ops">${running
          ? `<span class="muted-small">${t.status === 'pending' ? '排队中' : '执行中'}</span>`
          : `<button class="btn sm" data-retry="${t.id}">重试</button>
             <button class="btn sm danger" data-del="${t.id}">删除</button>`}</td>
      </tr>`;
    }

    function render() {
      if (!state.items.length) {
        box.innerHTML = '<div class="empty">没有符合条件的任务。可以先到「上传素材」跑一次检测，或清空筛选条件。</div>';
        syncBulk();
        return;
      }
      const shown = state.items.length;
      const hasMore = shown < state.total;
      box.innerHTML = `
        <div class="table-wrap">
          <table class="grid">
            <thead>
              <tr>
                <th style="width:34px"><input type="checkbox" id="chkAll" /></th>
                <th>ID</th><th>媒体文件</th><th>大小</th><th>分辨率</th><th>帧率</th>
                <th>总帧数</th><th>总时长</th><th>模式</th><th>状态</th>
                <th>处理帧数</th><th>耗时</th><th>创建时间</th><th style="width:120px">操作</th>
              </tr>
            </thead>
            <tbody>${state.items.map(rowHtml).join('')}</tbody>
          </table>
        </div>
        <div class="list-status">已显示 ${shown} / 共 ${state.total} 条</div>
        <div class="load-more" id="tasksSentinel">${hasMore ? '向下滚动加载更多…' : '已全部加载'}</div>`;
      bind();
      syncBulk();
      observeSentinel();
    }

    function observeSentinel() {
      const s = $('#tasksSentinel');
      if (!s) return;
      if (observer) observer.disconnect();
      observer = new IntersectionObserver((entries) => {
        if (entries[0].isIntersecting) loadMore();
      }, { rootMargin: '200px 0px' });
      observer.observe(s);
    }

    function setPageChecked(checked) {
      state.items.forEach((t) => {
        if (checked) state.selected.add(t.id); else state.selected.delete(t.id);
      });
      $$('.rowchk', box).forEach((el) => { el.checked = checked; });
      const all = $('#chkAll');
      if (all) all.checked = checked;
      syncBulk();
    }

    function bind() {
      $$('tbody tr', box).forEach((tr) => {
        tr.ondblclick = (e) => {
          if (e.target.closest('input,button')) return;
          location.href = `task.html?id=${tr.dataset.id}`;
        };
      });

      $$('.rowchk', box).forEach((el) => {
        el.onchange = () => {
          const id = Number(el.dataset.id);
          if (el.checked) state.selected.add(id); else state.selected.delete(id);
          syncBulk();
        };
      });

      const all = $('#chkAll');
      if (all) {
        all.checked = state.items.length > 0 && state.items.every((t) => state.selected.has(t.id));
        all.onchange = () => setPageChecked(all.checked);
      }

      $$('button[data-del]', box).forEach((btn) => {
        btn.onclick = () => deleteTasks([Number(btn.dataset.del)]);
      });
      $$('button[data-retry]', box).forEach((btn) => {
        btn.onclick = () => retryTask(Number(btn.dataset.retry));
      });
    }

    function closeCtxMenu() {
      const m = document.getElementById('ctxMenu');
      if (m) m.remove();
      document.removeEventListener('mousedown', onAnyMouseDown, true);
    }

    function onAnyMouseDown(e) {
      const m = document.getElementById('ctxMenu');
      if (m && !m.contains(e.target)) closeCtxMenu();
    }

    function openCtxMenu(x, y) {
      closeCtxMenu();
      const menu = document.createElement('div');
      menu.className = 'ctxmenu';
      menu.id = 'ctxMenu';
      const n = state.selected.size;
      menu.innerHTML = `
        <button data-ctx="all">全选此页（${state.items.length}）</button>
        <button data-ctx="none" ${n ? '' : 'disabled'}>取消全选</button>
        <div class="ctx-sep"></div>
        <button data-ctx="del" ${n ? '' : 'disabled'}>删除选中（${n}）</button>`;
      document.body.appendChild(menu);
      const w = menu.offsetWidth;
      const h = menu.offsetHeight;
      menu.style.left = `${Math.min(x, window.innerWidth - w - 8)}px`;
      menu.style.top = `${Math.min(y, window.innerHeight - h - 8)}px`;
      menu.querySelectorAll('button').forEach((b) => {
        b.onclick = () => {
          const act = b.dataset.ctx;
          if (act === 'all') setPageChecked(true);
          if (act === 'none') setPageChecked(false);
          if (act === 'del') deleteTasks([...state.selected]);
          closeCtxMenu();
        };
      });
      setTimeout(() => document.addEventListener('mousedown', onAnyMouseDown, true), 0);
      const esc = (e) => { if (e.key === 'Escape') { closeCtxMenu(); document.removeEventListener('keydown', esc); } };
      document.addEventListener('keydown', esc);
      window.addEventListener('scroll', closeCtxMenu, { once: true, passive: true });
    }

    box.addEventListener('contextmenu', (e) => {
      if (!$('#tasksBox .grid')) return;
      if (e.target.closest('button')) return;
      e.preventDefault();
      openCtxMenu(e.clientX, e.clientY);
    });

    async function deleteTasks(ids) {
      if (!ids.length) { toast('先勾选要删除的任务', true); return; }
      const labels = ids.length === 1 ? `任务 #${ids[0]}` : `${ids.length} 条任务`;
      const ok = await showConfirm({
        title: `删除${labels}？`,
        lines: [
          '会同时删除：任务记录、检测框、帧记录、告警，以及对应的媒体文件（原始视频 / 红外 + 抽帧图）。',
          '同一媒体若还有其它任务，则保留该媒体文件。',
          '此操作不可恢复。',
        ],
        okText: '删除',
      });
      if (!ok) return;
      try {
        if (ids.length === 1) {
          await api(`/detect-tasks/${ids[0]}?delete_media=true`, { method: 'DELETE' });
          toast(`已删除任务 #${ids[0]}（记录与文件已清理，共享媒体除外）`);
        } else {
          const r = await api('/detect-tasks/bulk-delete', { method: 'POST', body: { ids, delete_media: true } });
          const skipped = (r.skipped || []).length;
          if (!r.deleted && !skipped) {
            toast('没有删除任何任务（可能已不存在或已结束）', true);
            await load();
            return;
          }
          toast(skipped ? `已删除 ${r.deleted} 条，跳过 ${skipped} 条（${r.skipped[0].reason}）` : `已删除 ${r.deleted} 条（记录与文件已清理，共享媒体除外）`, skipped > 0);
        }
        state.selected.clear();
        syncBulk();
        await load();
      } catch (err) {
        toast(`删除失败：${err.message}${err.code ? '（' + err.code + '）' : ''}`, true);
      }
    }

    async function retryTask(id) {
      try {
        await api(`/detect-tasks/${id}/retry`, { method: 'POST' });
        toast(`任务 #${id} 已重新排队`);
        await load();
      } catch (err) {
        toast(`重试失败：${err.message}${err.code ? '（' + err.code + '）' : ''}`, true);
      }
    }

    $('#refreshTasks').onclick = load;
    $('#btnSearch').onclick = load;
    $('#btnReset').onclick = () => {
      $('#fStatus').value = '';
      $('#fMode').value = '';
      $('#fQ').value = '';
      $('#fFrom').value = '';
      $('#fTo').value = '';
      load();
    };
    $('#fQ').onkeydown = (e) => { if (e.key === 'Enter') load(); };
    $('#bulkDelete').onclick = () => deleteTasks([...state.selected]);

    await load();
  })();
}
