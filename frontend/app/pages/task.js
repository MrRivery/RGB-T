/* 业务界面 2：检测详情（task.html?id=17）
 *
 * 三块内容：
 *   1) 基本信息（含模式选择原因）
 *   2) 播放器：自动播放 + 播放/暂停 + 逐帧 + 进度条跳看 + 报警帧红色标记
 *   3) 报警帧与全部处理帧的快捷跳转
 */
(async function () {
  await requireAuth();
  try { await document.fonts.load('12px MapleMono'); } catch {}
  mountTopbar('tasks');

  /* ---------------- 采样帧 / 判定依据：可读化渲染（不再直接展示 JSON） ---------------- */
  const EV_MODE_LABELS = { auto: '自动', rgb: '可见光 RGB', ir: '热红外 IR', fusion: '双模态协同' };
  const EV_LABELS = {
    has_rgb: 'RGB 可用', has_ir: 'IR 可用', sample_count: '采样帧数',
    stats_rgb: 'RGB 采样统计', stats_ir: 'IR 采样统计', thresholds: '阈值',
    ir_quality: 'IR 质量', segments: '分段评估', confidence_feedback: '置信度反馈',
    brightness: '亮度', contrast: '对比度', sharpness: '清晰度',
    dark: '低照度阈值', ir_min_contrast: '红外最低对比度', ir_min_sharpness: '红外最低清晰度',
    base_candidate: '基准候选', box_frames: '有框帧', candidate: '候选模式',
    current: '当前模式', frames: '帧数', frames_since_switch: '累计帧',
    high_conf: '高置信阈值', low_conf: '低置信阈值', max_score: '最高分',
    mean_max_score: '平均最高分', min_dwell_frames: '最短保持',
    mode: '模式', patience: '连续确认', pending: '待确认', pending_count: '待确认段数',
    segment_index: '段序号', switched: '已切换', ir_usable: 'IR 可用',
    contrast_ok: '对比度达标', sharpness_ok: '清晰度达标', usable: 'IR 可用',
    threshold: '阈值', note: '说明', from: '从', to: '到',
  };
  function evMode(v) { return EV_MODE_LABELS[v] || v || '—'; }
  function evNum(v, digits = 1) {
    if (v == null || v === '') return '—';
    const n = Number(v);
    return Number.isFinite(n) ? n.toFixed(digits) : '—';
  }
  function evBool(v) { return v === true ? '是' : v === false ? '否' : '—'; }
  function evLabel(k) { return EV_LABELS[k] || k; }
  function parseEvidence(raw) {
    if (raw == null || raw === '') return null;
    if (typeof raw === 'object') return raw;
    try { return JSON.parse(raw); } catch { return null; }
  }
  function evStatsTable(ev) {
    if (!ev.stats_rgb && !ev.stats_ir) return '';
    const rgb = ev.stats_rgb || {};
    const ir = ev.stats_ir || {};
    const count = ev.sample_count != null ? ` · 采样 ${evNum(ev.sample_count, 0)} 帧` : '';
    const row = (key, name) => `<tr><td>${name}</td><td>${evNum(rgb[key], 1)}</td><td>${evNum(ir[key], 1)}</td></tr>`;
    return `<div class="ev-section">
      <div class="ev-section-title">采样帧统计 <span>中位数${count}</span></div>
      <table class="ev-table">
        <thead><tr><th>指标</th><th>可见光 RGB</th><th>热红外 IR</th></tr></thead>
        <tbody>${row('brightness', '亮度')}${row('contrast', '对比度')}${row('sharpness', '清晰度')}</tbody>
      </table>
    </div>`;
  }
  function evThresholdChecks(ev) {
    const th = ev.thresholds || {};
    const rgb = ev.stats_rgb || {};
    const ir = ev.stats_ir || {};
    const checks = [];
    const add = (label, actual, op, threshold, hit) => {
      if (actual == null || threshold == null) return;
      checks.push({ label, formula: `${actual} ${op} ${threshold}`, hit: !!hit });
    };
    if (rgb.brightness != null && th.dark != null) {
      add('低照度', `RGB 亮度 ${evNum(rgb.brightness)}`, '<', evNum(th.dark, 0), Number(rgb.brightness) < Number(th.dark));
    }
    if (rgb.contrast != null && th.contrast != null) {
      add('低对比', `RGB 对比度 ${evNum(rgb.contrast)}`, '<', evNum(th.contrast, 0), Number(rgb.contrast) < Number(th.contrast));
    }
    if (rgb.sharpness != null && th.sharpness != null) {
      add('低清晰', `RGB 清晰度 ${evNum(rgb.sharpness, 0)}`, '<', evNum(th.sharpness, 0), Number(rgb.sharpness) < Number(th.sharpness));
    }
    if (ir.contrast != null && th.ir_min_contrast != null) {
      add('IR 对比度不足', `IR 对比度 ${evNum(ir.contrast)}`, '<', evNum(th.ir_min_contrast, 0), Number(ir.contrast) < Number(th.ir_min_contrast));
    }
    if (ir.sharpness != null && th.ir_min_sharpness != null) {
      add('IR 清晰度不足', `IR 清晰度 ${evNum(ir.sharpness, 0)}`, '<', evNum(th.ir_min_sharpness, 0), Number(ir.sharpness) < Number(th.ir_min_sharpness));
    }
    if (!checks.length) return '';
    const items = checks.map((c) => `<div class="ev-check ${c.hit ? 'is-hit' : ''}">
      <div class="ev-check-top"><span class="ev-check-label">${c.label}</span><span class="ev-badge ${c.hit ? 'warn' : 'ok'}">${c.hit ? '触发' : '正常'}</span></div>
      <div class="ev-check-formula">${c.formula}</div>
    </div>`).join('');
    return `<div class="ev-section">
      <div class="ev-section-title">阈值判定 <span>采样统计 vs 配置阈值</span></div>
      <div class="ev-checks">${items}</div>
    </div>`;
  }
  function evInlineStats(label, s) {
    if (!s) return '';
    return `<span><b>${label}</b> 亮度 ${evNum(s.brightness)} · 对比度 ${evNum(s.contrast)} · 清晰度 ${evNum(s.sharpness)}</span>`;
  }
  function evSegmentCard(seg, i) {
    if (!seg || typeof seg !== 'object') return '';
    const idx = Number.isFinite(Number(seg.segment_index)) ? Number(seg.segment_index) + 1 : i + 1;
    const switched = seg.switched === true;
    const pending = seg.pending ?? seg.pending_mode ?? null;
    const pendingText = `${pending ? evMode(pending) + ' · ' : ''}${evNum(seg.pending_count, 0)}/${evNum(seg.patience, 0)}`;
    const summary = `<summary>
      <span class="ev-seg-index">段 ${idx}</span>
      <span class="ev-seg-main">${evMode(seg.current || seg.mode)} → 候选 ${evMode(seg.candidate)}</span>
      <span class="ev-seg-score">最高 <b>${evNum(seg.max_score, 3)}</b> · 平均 <b>${evNum(seg.mean_max_score, 3)}</b></span>
      <span class="ev-badge ${switched ? 'warn' : 'muted'}">${switched ? '已切换' : '未切换'}</span>
    </summary>`;
    const body = `<div class="ev-seg-body">
      <div class="ev-kv">
        <span>帧数 <b>${evNum(seg.frames, 0)}</b></span>
        <span>有框帧 <b>${evNum(seg.box_frames, 0)}</b></span>
        <span>基准候选 <b>${evMode(seg.base_candidate)}</b></span>
        <span>当前 <b>${evMode(seg.current || seg.mode)}</b></span>
        <span>候选 <b>${evMode(seg.candidate)}</b></span>
        <span>累计帧 <b>${evNum(seg.frames_since_switch, 0)}</b></span>
        <span>待确认 <b>${pendingText}</b></span>
        <span>高/低置信阈值 <b>${evNum(seg.high_conf, 2)} / ${evNum(seg.low_conf, 2)}</b></span>
        <span>最短保持 <b>${evNum(seg.min_dwell_frames, 0)} 帧</b></span>
        <span>IR 可用 <b>${evBool(seg.ir_usable)}</b></span>
      </div>
      <div class="ev-seg-stats">${evInlineStats('RGB', seg.stats_rgb)}${evInlineStats('IR', seg.stats_ir)}</div>
    </div>`;
    return `<details class="ev-seg">${summary}${body}</details>`;
  }
  function evSegmentsList(segments) {
    if (!Array.isArray(segments) || !segments.length) return '';
    return `<div class="ev-section">
      <div class="ev-section-title">分段评估 <span>共 ${segments.length} 段 · 点击每段展开</span></div>
      <div class="ev-segments">${segments.map(evSegmentCard).join('')}</div>
    </div>`;
  }
  function evConfidenceFeedback(cf) {
    if (!cf || typeof cf !== 'object') return '';
    const bits = [];
    if (cf.frames != null) bits.push(`采样帧 <b>${evNum(cf.frames, 0)}</b>`);
    if (cf.mean_max_score != null) bits.push(`平均最高分 <b>${evNum(cf.mean_max_score, 3)}</b>`);
    if (cf.max_score != null) bits.push(`最高分 <b>${evNum(cf.max_score, 3)}</b>`);
    if (cf.box_frames != null) bits.push(`有框帧 <b>${evNum(cf.box_frames, 0)}</b>`);
    if (cf.threshold != null) bits.push(`阈值 <b>${evNum(cf.threshold, 2)}</b>`);
    if (cf.switched != null) bits.push(`已切换 <b>${evBool(cf.switched)}</b>`);
    if (cf.from || cf.to) bits.push(`模式 <b>${evMode(cf.from)} → ${evMode(cf.to)}</b>`);
    return `<div class="ev-section">
      <div class="ev-section-title">前 N 帧置信度反馈</div>
      ${cf.note ? `<div class="ev-note">${esc(String(cf.note))}</div>` : ''}
      <div class="ev-kv">${bits.map((x) => `<span>${x}</span>`).join('')}</div>
    </div>`;
  }
  function evGenericValue(v, depth = 0) {
    if (v == null) return '—';
    if (typeof v === 'boolean') return evBool(v);
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '—';
    if (typeof v === 'string') return esc(v);
    if (Array.isArray(v)) {
      if (!v.length) return '—';
      if (depth >= 2) return `[${v.length} 项]`;
      return v.map((x, i) => `<div class="ev-raw-item">${i + 1}. ${evGenericValue(x, depth + 1)}</div>`).join('');
    }
    if (typeof v === 'object') {
      if (depth >= 2) return '…';
      return Object.entries(v).map(([k, x]) => `<div class="ev-raw-item"><b>${esc(evLabel(k))}</b>：${evGenericValue(x, depth + 1)}</div>`).join('');
    }
    return esc(String(v));
  }
  function evExtras(ev) {
    const known = new Set(['has_rgb', 'has_ir', 'sample_count', 'stats_rgb', 'stats_ir', 'thresholds', 'ir_quality', 'segments', 'confidence_feedback']);
    const extras = Object.entries(ev).filter(([k, v]) => !known.has(k) && v != null);
    if (!extras.length) return '';
    return `<details class="ev-extra"><summary>其他依据字段（${extras.length}）</summary>
      <div class="ev-raw">${extras.map(([k, v]) => `<div class="ev-raw-item"><b>${esc(evLabel(k))}</b>：${evGenericValue(v)}</div>`).join('')}</div>
    </details>`;
  }
  function renderEvidenceObject(ev, task) {
    const knownKeys = ['has_rgb', 'has_ir', 'sample_count', 'stats_rgb', 'stats_ir', 'thresholds', 'ir_quality', 'segments', 'confidence_feedback'];
    if (!knownKeys.some((k) => k in ev)) {
      return `<div class="ev-panel"><div class="ev-raw">${evGenericValue(ev)}</div></div>`;
    }
    const parts = [];
    const chips = [];
    if (ev.sample_count != null) chips.push(`采样帧 <b>${evNum(ev.sample_count, 0)}</b> 帧`);
    if (ev.has_rgb != null) chips.push(`RGB <b>${ev.has_rgb ? '可用' : '缺失'}</b>`);
    if (ev.has_ir != null) chips.push(`IR <b>${ev.has_ir ? '可用' : '缺失'}</b>`);
    if (ev.ir_quality && typeof ev.ir_quality === 'object') {
      chips.push(`IR 质量 <b>${ev.ir_quality.usable ? '可用' : '不足'}</b>`);
    }
    parts.push(`<div class="ev-summary">
      <div class="ev-verdict"><span class="ev-kicker">自动判定</span><span class="ev-mode-pill">${esc(evMode(task && task.actual_mode))}</span></div>
      <div class="ev-meta">${chips.map((c) => `<span class="ev-chip">${c}</span>`).join('')}</div>
    </div>`);
    if (task && task.decision_reason) parts.push(`<div class="ev-reason-line">${esc(task.decision_reason)}</div>`);
    parts.push(evStatsTable(ev));
    parts.push(evThresholdChecks(ev));
    parts.push(evSegmentsList(ev.segments));
    parts.push(evConfidenceFeedback(ev.confidence_feedback));
    parts.push(evExtras(ev));
    return `<div class="ev-panel">${parts.join('')}</div>`;
  }
  function renderDecisionEvidence(raw, task) {
    if (!raw) return '';
    const ev = parseEvidence(raw);
    if (!ev) {
      return `<div class="ev-panel"><div class="ev-note">选择依据无法解析，以下为原始文本：</div><pre class="ev-fallback-pre">${esc(String(raw))}</pre></div>`;
    }
    if (typeof ev !== 'object' || Array.isArray(ev)) {
      return `<div class="ev-panel"><div class="ev-raw">${evGenericValue(ev)}</div></div>`;
    }
    return renderEvidenceObject(ev, task);
  }
  function decisionEvidenceSummary(raw, task) {
    const ev = parseEvidence(raw);
    if (!ev || typeof ev !== 'object') return '';
    const bits = [];
    if (ev.sample_count != null) bits.push(`采样 ${evNum(ev.sample_count, 0)} 帧`);
    if (Array.isArray(ev.segments) && ev.segments.length) bits.push(`${ev.segments.length} 段评估`);
    if (task && task.actual_mode) bits.push(evMode(task.actual_mode));
    return bits.length ? `（${bits.join(' · ')}）` : '';
  }
  function fmtMetricTime(ms) {
    if (ms == null || !Number.isFinite(Number(ms))) return '—';
    const n = Number(ms);
    if (n >= 1000) return `${(n / 1000).toFixed(3).replace(/\.?0+$/, '')} s`;
    return `${Math.round(n)} ms`;
  }
  function fmtMetricPct(p) {
    if (!Number.isFinite(Number(p))) return '0%';
    return `${Number(p).toFixed(1).replace(/\.0$/, '')}%`;
  }

  const detailBox = $('#detailBox');
  const taskId = queryParam('id');
  if (!taskId) {
    detailBox.innerHTML = '<div class="card"><div class="empty">缺少任务 ID。</div></div>';
    return;
  }
  const initialFrameParam = queryParam('frame');
  const initialFrame = (
    initialFrameParam != null && initialFrameParam !== '' && /^\d+$/.test(initialFrameParam)
  ) ? Number(initialFrameParam) : null;

  let task, frames, boxesByFrame, regionList;
  // 处理中实时状态：renderFrameBoxes 也要读它（角标前缀），所以提前声明
  const LIVE = { running: false, total: null, processed: 0, done: false, frontierMs: 0, waiting: false, wsOk: false, lastFrameAt: 0 };
  let pollTimer = 0;
  try {
    task = await api(`/detect-tasks/${taskId}`);
    frames = await api(`/detect-tasks/${taskId}/frames`);
    const allDets = await api(`/detect-tasks/${taskId}/detections`);
    // 警戒区域：播放时要叠在画面上，所以和检测结果一起加载
    regionList = await api(`/regions?media_id=${task.media_id}`);
    boxesByFrame = new Map();
    for (const d of allDets) {
      if (!boxesByFrame.has(d.frame_index)) boxesByFrame.set(d.frame_index, []);
      boxesByFrame.get(d.frame_index).push(d);
    }
  } catch (err) {
    detailBox.innerHTML = `<div class="card"><div class="empty">加载失败：${esc(err.message)}</div></div>`;
    return;
  }

  const media = task.media || {};
  const isVideo = media.media_type === 'video';
  const hotFrames = frames.filter((f) => f.intrusion_count > 0);
  const stride = media.frame_stride || 1;

  let jumpToFrame = () => {};
  let scrubDragging = false;
  window.addEventListener('pointerup', () => { scrubDragging = false; });

  /** 把连续帧归并成区间：相邻帧的帧号差不超过抽帧步长就算同一段 */
  function groupConsecutive(list, step) {
    const sorted = [...list].sort((a, b) => a.frame_index - b.frame_index);
    const groups = [];
    for (const f of sorted) {
      const last = groups[groups.length - 1];
      if (last && f.frame_index - last[last.length - 1].frame_index <= (step || 1)) {
        last.push(f);
      } else {
        groups.push([f]);
      }
    }
    return groups;
  }

  /** 全部处理帧：按「报警 / 正常」连续段归并 */
  function groupByStatus(list, step) {
    const sorted = [...list].sort((a, b) => a.frame_index - b.frame_index);
    const groups = [];
    for (const f of sorted) {
      const hot = (f.intrusion_count || 0) > 0;
      const last = groups[groups.length - 1];
      if (last && last.hot === hot &&
          f.frame_index - last.frames[last.frames.length - 1].frame_index <= (step || 1)) {
        last.frames.push(f);
      } else {
        groups.push({ hot, frames: [f] });
      }
    }
    return groups;
  }

  function rangeLabel(framesGroup) {
    const a = framesGroup[0].frame_index;
    const b = framesGroup[framesGroup.length - 1].frame_index;
    return a === b ? `帧 ${a}` : `帧 ${a}–${b}`;
  }

  /** 底部进度条的报警标记：按连续区间合并，而不是每个报警帧画一根红柱。 */
  function renderSeekMarks(hot) {
    const marks = $('#seekMarks');
    if (!marks || !isVideo) return;
    const dur = Number(media.duration_ms) || 0;
    if (!dur) { marks.innerHTML = ''; return; }
    const fps = Number(media.fps) || 25;
    const tsOf = (f) => (f.frame_ts_ms != null ? Number(f.frame_ts_ms) : (f.frame_index / fps) * 1000);
    marks.innerHTML = groupConsecutive(hot, stride).map((g) => {
      const a = Math.min(dur, Math.max(0, tsOf(g[0])));
      const b = Math.min(dur, Math.max(a, tsOf(g[g.length - 1])));
      const left = (a / dur) * 100;
      const width = Math.max(0.35, ((b - a) / dur) * 100);
      const label = g.length === 1
        ? `报警帧 ${g[0].frame_index}`
        : `报警帧 ${g[0].frame_index}–${g[g.length - 1].frame_index}（${g.length} 帧）`;
      return `<div class="alert-range" style="left:${left.toFixed(3)}%;width:${width.toFixed(3)}%" title="${label}"></div>`;
    }).join('');
  }

  function groupHtml(group, showStatus) {
    const list = group.frames;
    const hot = !!group.hot;
    const count = list.length;
    const slider = (isVideo && count > 1)
      ? `<input type="range" class="frame-scrub" min="0" max="${count - 1}" step="1" value="0" title="拖动查看这一区间的帧" />`
      : '';
    return `<div class="range-group${hot ? ' hot' : ''}">
      <div class="range-head">
        ${showStatus ? `<span class="tag ${hot ? 'err' : 'mut'}">${hot ? '报警' : '正常'}</span>` : '<span class="tag err">报警</span>'}
        <span class="range-label">${rangeLabel(list)}</span>
        <span class="range-count muted-small">${count} 帧</span>
      </div>
      ${slider ? `<div class="range-slider">
        ${slider}
        <span class="scrub-now muted-small">帧 ${list[0].frame_index}</span>
      </div>` : ''}
    </div>`;
  }

  function bindScrubbers(container, groups) {
    container.querySelectorAll('.range-group').forEach((row, idx) => {
      const slider = row.querySelector('.frame-scrub');
      if (!slider) return;
      const g = groups[idx];
      const now = row.querySelector('.scrub-now');
      const setScrubPct = () => {
        const max = Number(slider.max) || 0;
        const pct = max > 0 ? (Number(slider.value) / max) * 100 : 0;
        slider.style.setProperty('--scrub-pct', `${Math.max(0, Math.min(100, pct))}%`);
      };
      setScrubPct();
      slider.addEventListener('input', () => {
        setScrubPct();
        const f = g.frames[Number(slider.value)];
        if (!f) return;
        if (now) now.textContent = '帧 ' + f.frame_index;
        jumpToFrame(f);
      });
      slider.addEventListener('pointerdown', () => { scrubDragging = true; });
      // 松开后只恢复实时刷新，不重建 DOM（避免把滑块位置重置回 0）
      const finish = () => { scrubDragging = false; };
      slider.addEventListener('change', finish);
      // 与底部进度条一致：悬停侧边帧滑块时，在滑块上方显示带框缩略图。
      const onSliderHover = (e) => {
        if (!g.frames.length) return;
        const r = slider.getBoundingClientRect();
        const pct = Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)));
        const idx = Math.round(pct * (g.frames.length - 1));
        const f = g.frames[idx];
        if (!f) return;
        const fps = Number(media.fps) || 25;
        const ms = f.frame_ts_ms != null ? Number(f.frame_ts_ms) : (f.frame_index / fps) * 1000;
        showFramePreview(ms, e.clientX, r.top - 4);
      };
      slider.addEventListener('pointerenter', onSliderHover);
      slider.addEventListener('pointermove', onSliderHover);
      slider.addEventListener('mouseenter', onSliderHover);
      slider.addEventListener('mousemove', onSliderHover);
      slider.addEventListener('pointerleave', hideSeekPreview);
      slider.addEventListener('mouseleave', hideSeekPreview);
    });
  }

  function renderChips() {
    if (scrubDragging) return;
    const hot = frames.filter((f) => (f.intrusion_count || 0) > 0);
    const hotCount = $('#hotCount');
    if (hotCount) hotCount.textContent = hot.length;

    const hotWrap = $('#hotChipsWrap');
    if (hotWrap) {
      const groups = groupConsecutive(hot, stride).map((fl) => ({ hot: true, frames: fl }));
      hotWrap.innerHTML = groups.length
        ? `<div class="range-groups">${groups.map((g) => groupHtml(g, false)).join('')}</div>`
        : '<div class="empty" style="padding:18px" id="hotEmpty">该任务没有产生侵入告警。检查是否设置了警戒区域，或目标是否落在区域外。</div>';
      bindScrubbers(hotWrap, groups);
    }

    renderSeekMarks(hot);

    const all = $('#allChips');
    if (all) {
      const groups = groupByStatus(frames, stride);
      all.innerHTML = groups.length
        ? `<div class="range-groups">${groups.map((g) => groupHtml(g, true)).join('')}</div>`
        : '<span class="muted-small" id="allChipsEmpty">暂无（等待第一帧…）</span>';
      bindScrubbers(all, groups);
    }
  }

  document.title = `${media.original_name || '检测任务 ' + task.id} · 检测详情`;

  const evSummaryText = task.decision_evidence ? decisionEvidenceSummary(task.decision_evidence, task) : '';
  const evHtml = task.decision_evidence ? renderDecisionEvidence(task.decision_evidence, task) : '';
  const basicProcessed = Number(task.frames_processed || 0);
  const basicTotal = Number(media.total_frames || 0);
  const basicPct = basicTotal > 0
    ? Math.min(100, (basicProcessed / basicTotal) * 100)
    : (task.status === 'succeeded' ? 100 : 0);
  const basicElapsedMs = task.elapsed_ms != null ? Number(task.elapsed_ms) : null;
  const basicInferMs = task.inference_ms_total != null ? Number(task.inference_ms_total) : null;
  const basicInferPct = (basicElapsedMs != null && basicElapsedMs > 0 && basicInferMs != null && Number.isFinite(basicInferMs))
    ? Math.max(0, Math.min(100, (basicInferMs / basicElapsedMs) * 100))
    : null;
  const basicTimeTitle = basicInferPct != null
    ? `时间占比：推理 ${basicInferPct.toFixed(1)}% · 其他 ${(100 - basicInferPct).toFixed(1)}%`
    : '时间占比：—';

  detailBox.innerHTML = `
    <div class="detail-head">
      <a class="back back-btn" href="home.html#secTasks" aria-label="返回检测任务列表">
        <img src="assets/back-arrow-bold.svg?v=1" alt="" width="19" height="19" />
        <span>返回列表</span>
      </a>
      <h1>${esc(media.original_name || '检测任务 ' + task.id)}</h1>
      <span id="taskStatus">${statusTag(task.status)}</span>
      <span class="tag mut">${task.requested_mode}${task.actual_mode ? ' → ' + task.actual_mode : ''}</span>
      ${(task.status === 'pending' || task.status === 'running') ? '<button class="btn sm" id="btnCancel">取消任务</button>' : ''}
    </div>

    <div class="card basic-card">
      <div class="basic-head">
        <h2>基本信息</h2>
        <span class="basic-sub">媒体参数 · 处理概况</span>
      </div>

      <div class="basic-stats">
        <div class="bstat bstat-frames">
          <div class="bstat-k"><span>处理帧数</span><span class="bstat-tag" id="kvPct">${fmtMetricPct(basicPct)}</span></div>
          <div class="bstat-v"><b id="kvFrames">${basicProcessed}</b><span class="bstat-unit" id="kvFramesTotal">/ ${basicTotal || '—'} 帧</span></div>
          <div class="progress-track"><div class="progress-fill" id="kvProgressFill" style="width:${basicPct.toFixed(1)}%"></div></div>
        </div>
        <div class="bstat bstat-time">
          <div class="btime-main">
            <div class="btime-row">
              <span class="btime-k">端到端</span>
              <span class="btime-v"><b id="kvElapsed">${fmtMetricTime(task.elapsed_ms)}</b><span id="kvElapsedRaw">${task.elapsed_ms != null ? Math.round(Number(task.elapsed_ms)) + ' ms' : '—'}</span></span>
            </div>
            <div class="btime-sep"></div>
            <div class="btime-row">
              <span class="btime-k">推理累计</span>
              <span class="btime-v"><b id="kvInfer">${fmtMetricTime(task.inference_ms_total)}</b><span id="kvInferRaw">${task.inference_ms_total != null ? Math.round(Number(task.inference_ms_total)) + ' ms' : '—'}</span></span>
            </div>
          </div>
          <div class="btime-pie" id="kvTimePie" tabindex="0" aria-label="${basicTimeTitle}">
            <div class="btime-donut-wrap">
              <svg class="btime-donut" viewBox="0 0 42 42" aria-hidden="true">
                <circle cx="21" cy="21" r="15.915" fill="none" stroke="#e2e8f0" stroke-width="5"/>
                <circle id="kvTimePieArc" cx="21" cy="21" r="15.915" fill="none" stroke="#2563eb" stroke-width="5" stroke-dasharray="${basicInferPct != null ? `${basicInferPct.toFixed(1)} ${(100 - basicInferPct).toFixed(1)}` : '0 100'}" transform="rotate(-90 21 21)"/>
              </svg>
              <div class="btime-donut-center"><b id="kvTimePiePct">${basicInferPct != null ? basicInferPct.toFixed(1) + '%' : '—'}</b></div>
            </div>
            <div class="btime-tip" role="tooltip">
              <div class="btime-tip-title">时间占比</div>
              <div class="btime-tip-row"><i class="btime-tip-dot infer"></i><span>推理</span><b id="kvTimeTipInfer">${basicInferPct != null ? basicInferPct.toFixed(1) + '%' : '—'}</b></div>
              <div class="btime-tip-row"><i class="btime-tip-dot other"></i><span>其他</span><b id="kvTimeTipOther">${basicInferPct != null ? (100 - basicInferPct).toFixed(1) + '%' : '—'}</b></div>
            </div>
          </div>
        </div>
        <div class="bstat">
          <div class="bstat-k"><span>平均推理</span></div>
          <div class="bstat-v"><b id="kvAvgInfer">${task.inference_ms_total != null && basicProcessed > 0 ? (Number(task.inference_ms_total) / basicProcessed).toFixed(2) + ' ms' : '—'}</b></div>
          <div class="bstat-note">推理累计 ÷ 处理帧数</div>
        </div>
      </div>

      <div class="basic-meta">
        <span class="bmeta"><span class="bmeta-k">分辨率</span><span class="bmeta-v">${media.width && media.height ? `${media.width}×${media.height}` : '—'}</span></span>
        <span class="bmeta"><span class="bmeta-k">帧率</span><span class="bmeta-v">${media.fps != null ? Number(media.fps).toFixed(2) + ' fps' : '—'}</span></span>
        <span class="bmeta"><span class="bmeta-k">总时长</span><span class="bmeta-v">${media.duration_ms != null ? fmtDuration(media.duration_ms) : '—'}</span></span>
      </div>

      <div class="decision-box">
        <div class="decision-head">
          <span class="decision-kicker">模式选择</span>
          <span class="decision-tag">${esc(task.requested_mode || 'auto')}${task.actual_mode ? ' → ' + esc(task.actual_mode) : ''}</span>
          <span class="decision-reason">${esc(task.decision_reason || '—')}</span>
        </div>
        ${task.decision_evidence ? `<details class="decision-evidence">
          <summary>查看采样帧与判定依据${evSummaryText}</summary>
          ${evHtml}
        </details>` : ''}
      </div>
    </div>

    <div class="card">
      <h2>画面与进度</h2>
      <div class="player-tools">
        <label class="chk">
          <input type="checkbox" id="chkRegions" ${regionList.length ? 'checked' : 'disabled'} />
          显示警戒区域${regionList.length ? `（${regionList.length} 个）` : '（未设置）'}
        </label>
        <label class="chk" title="只在画面上合并同目标的近邻框，不改数据库/告警">
          <input type="checkbox" id="chkMergeGhosts" checked />
          合并重叠框（演示）
        </label>
        <label class="chk" title="显示同 track_id 的历史运动路径；由检测结果 track_id/track_state 生成">
          <input type="checkbox" id="chkTracks" checked />
          显示轨迹
        </label>
        <span style="font-size:12px;color:#94a3b8">实线 = confirmed；虚线 = tentative / static（不告警）</span>
        <span class="spacer"></span>
        ${isVideo ? '<button class="btn sm" id="btnDownload">下载标注视频</button>' : ''}
      </div>
      <div class="player-layout">
        <div class="player-main">
          <div class="player">
            <div class="media-box">
              <div class="fit" id="fitBox">
                ${isVideo
                  ? '<video id="vid" muted playsinline preload="auto"></video>'
                  : '<img class="frame" id="still" alt="检测帧" />'}
                <canvas class="overlay" id="overlay"></canvas>
              </div>
            </div>
          </div>

          ${isVideo ? `
          <div class="seek" id="seek" title="点击或拖动跳看（仅可跳到已处理区间）">
            <div class="track"></div>
            <div class="buffer" id="seekBuffer"></div>
            <div class="fill" id="seekFill"></div>
            <div class="knob" id="seekKnob"></div>
            <div id="seekMarks" style="position:absolute;inset:0;pointer-events:none"></div>
            <div class="seek-preview" id="seekPreview" hidden>
              <canvas id="seekPreviewCanvas" width="160" height="128"></canvas>
              <div class="seek-preview-meta">
                <span id="seekPreviewTime">00:00</span>
                <span id="seekPreviewFrame">帧 —</span>
              </div>
            </div>
          </div>

          <div class="controls">
            <button class="btn sm" id="btnPlay">暂停</button>
            <button class="btn sm" id="btnPrevFrame">◀ 上一帧</button>
            <button class="btn sm" id="btnNextFrame">下一帧 ▶</button>
            <span class="time" id="clock">00:00 / ${fmtClock(media.duration_ms || 0)}</span>
            <span class="spacer"></span>
            <span class="muted-small">自动播放（已静音）</span>
            <span class="frame-badge" id="frameBadge">—</span>
          </div>
          ` : `
          <div class="controls">
            <span class="frame-badge" id="frameBadge">—</span>
            <span class="spacer"></span>
            <span class="muted-small">静态图片，无时间轴</span>
          </div>
          `}
        </div>

        <aside class="frame-panel">
          <div class="frame-panel-head">
            <h3>报警帧（共 <span id="hotCount">${hotFrames.length}</span> 帧）</h3>
            <span class="muted-small">按区间归并，拖动查看</span>
          </div>
          <div id="hotChipsWrap"></div>

          <div class="frame-panel-head" style="margin-top:14px">
            <h3>全部处理帧</h3>
            <span class="muted-small">连续状态归并</span>
          </div>
          <div id="allChips"></div>
        </aside>
      </div>
    </div>`;

  // 初始渲染帧区间（之后实时处理中会由 renderChips 刷新）
  renderChips();

  // 方案 A：任务异步执行时，播放器初始化完成后由 startLive() 接管实时叠加，
  const btnCancel = $('#btnCancel');
  if (btnCancel) {
    btnCancel.onclick = async () => {
      if (!confirm('确定取消这个检测任务？已处理的部分结果会保留。')) return;
      btnCancel.disabled = true;
      btnCancel.textContent = '取消中…';
      try {
        await api(`/detect-tasks/${task.id}/cancel`, { method: 'POST' });
        toast('已请求取消，等待当前帧结束');
        setTimeout(() => location.reload(), 1200);
      } catch (err) {
        toast('取消失败：' + err.message, true);
        btnCancel.disabled = false;
        btnCancel.textContent = '取消任务';
      }
    };
  }

  const fitBox = $('#fitBox');
  const overlay = $('#overlay');
  const badge = $('#frameBadge');

  // 是否叠加显示警戒区域（有区域时默认开）
  let showRegions = regionList.length > 0;
  // 演示用：把同一目标的重叠近邻框在画面上合并为一个；不改 detections/告警
  let mergeGhosts = true;
  // 轨迹叠加：按 track_id 把各帧检测框中心连成路径；默认开
  let showTracks = true;
  let trackSegmentsCache = null;
  // 由「图片 / 视频」两个分支各自赋值，供开关和下载后重绘使用
  let redraw = () => {};

  const chkRegions = $('#chkRegions');
  if (chkRegions) {
    chkRegions.onchange = () => { showRegions = chkRegions.checked; redraw(); };
  }
  const chkMergeGhosts = $('#chkMergeGhosts');
  if (chkMergeGhosts) {
    mergeGhosts = chkMergeGhosts.checked;
    chkMergeGhosts.onchange = () => { mergeGhosts = chkMergeGhosts.checked; redraw(); };
  }
  const chkTracks = $('#chkTracks');
  if (chkTracks) {
    showTracks = chkTracks.checked;
    chkTracks.onchange = () => { showTracks = chkTracks.checked; redraw(); };
  }

  /* 下载标注视频：区域轮廓 + 检测框烧进画面，后端渲染。
     默认出 MP4(H.264)，没有 ffmpeg 时退回 WebM。
     下载要带 token，不能用 <a href> 直连，所以走 fetch → blob → 临时链。 */
  const btnDownload = $('#btnDownload');
  if (btnDownload) {
    btnDownload.onclick = async () => {
      const old = btnDownload.textContent;
      btnDownload.disabled = true;
      btnDownload.textContent = '渲染中…';
      try {
        const res = await fetch(`${API_BASE}/api/detect-tasks/${task.id}/render`, {
          headers: AUTH.token ? { Authorization: `Bearer ${AUTH.token}` } : {},
        });
        if (!res.ok) {
          let detail = '';
          try { detail = (await res.json()).message || ''; } catch { /* 非 JSON */ }
          throw new Error(detail || `HTTP ${res.status}`);
        }

        // 文件名和格式都以后端返回为准（可能是 mp4，也可能退回 webm）
        let name = `task${task.id}_annotated.mp4`;
        const cd = res.headers.get('content-disposition') || '';
        const m = cd.match(/filename="?([^"]+)"?/);
        if (m) name = m[1];
        const isWebm = name.endsWith('.webm');

        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        toast(`标注视频已开始下载（${isWebm ? 'WebM' : 'MP4'}）`);
      } catch (err) {
        toast('导出失败：' + err.message, true);
      } finally {
        btnDownload.disabled = false;
        btnDownload.textContent = old;
      }
    };
  }

  /* ---------------------------------------------------------- 叠加绘制 */

  /**
   * 把归一化框画到 canvas 上。
   * 关键点：视频/图片按 object-fit 等比缩放后会有留黑边，
   * 所以要先算出"实际显示区域"（缩放比 + 偏移），否则框会整体偏移。
   */


  /**
   * 仅用于画面显示：把同一目标的近邻重影框合并为一个。
   * 不改 detections、不改 track_id、不改告警；分析模式可关闭开关看全部框。
   * 先保留 alert_allowed，再按 score 排序，取中心距离/尺寸最合理者。
   */
  function collapseGhostBoxes(list) {
    if (!mergeGhosts || list.length < 2) return list;
    const sorted = [...list].sort((a, b) => {
      const aa = a.alert_allowed !== false ? 1 : 0, bb = b.alert_allowed !== false ? 1 : 0;
      return bb - aa || (b.score || 0) - (a.score || 0);
    });
    const kept = [];
    for (const b of sorted) {
      const bcx = (b.x1 + b.x2) / 2, bcy = (b.y1 + b.y2) / 2;
      const bd = Math.hypot(b.x2 - b.x1, b.y2 - b.y1) || 1e-6;
      const dup = kept.some((k) => {
        const kcx = (k.x1 + k.x2) / 2, kcy = (k.y1 + k.y2) / 2;
        const kd = Math.hypot(k.x2 - k.x1, k.y2 - k.y1) || 1e-6;
        const dist = Math.hypot(bcx - kcx, bcy - kcy) / Math.max(bd, kd);
        const wr = (b.x2 - b.x1) / Math.max(1e-6, k.x2 - k.x1);
        const hr = (b.y2 - b.y1) / Math.max(1e-6, k.y2 - k.y1);
        const sizeRatio = Math.max(wr, 1 / Math.max(wr, 1e-6)) * Math.max(hr, 1 / Math.max(hr, 1e-6));
        return dist <= 0.30 && sizeRatio <= 3.0;
      });
      if (!dup) kept.push(b);
    }
    return kept;
  }

  function renderFrameBoxes(frameIndex, natW, natH) {
    // frameIndex === null 表示"这个时间点还没处理到"：只画警戒区域，不画任何框
    const rawBoxes = frameIndex == null ? [] : (boxesByFrame.get(frameIndex) || []);
    const boxes = collapseGhostBoxes(rawBoxes);
    const f = frameIndex == null ? null : frames.find((x) => x.frame_index === frameIndex);
    const count = f ? f.intrusion_count : 0;

    if (frameIndex != null) {
      const prefix = LIVE.running
        ? `实时 ${LIVE.processed}${LIVE.total ? '/' + LIVE.total : ''} 帧` + (LIVE.waiting ? '（缓冲中）' : '') + ' · '
        : '';
      badge.textContent = prefix + `帧 ${frameIndex} · 目标 ${boxes.length} 个` + (count ? ` · 侵入 ${count}` : '');
    }

    // 多点侵入就逐个标红；这里按顺序取前 count 个
    const host = fitBox.getBoundingClientRect();
    overlay.width = Math.max(1, Math.round(host.width));
    overlay.height = Math.max(1, Math.round(host.height));
    const ctx = overlay.getContext('2d');
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    if (!natW || !natH) return;

    const scale = Math.min(overlay.width / natW, overlay.height / natH);
    const dw = natW * scale, dh = natH * scale;
    const ox = (overlay.width - dw) / 2, oy = (overlay.height - dh) / 2;
    ctx.lineWidth = 2;
    ctx.font = '12px MapleMono, ui-monospace, Consolas, monospace';

    // ---- 警戒区域：半透明填充 + 橙色轮廓，画在检测框下层 ----
    if (showRegions) {
      for (const r of regionList) {
        const rp = r.points;
        if (!rp || rp.length < 3) continue;

        ctx.beginPath();
        ctx.moveTo(ox + rp[0][0] * dw, oy + rp[0][1] * dh);
        for (let k = 1; k < rp.length; k++) ctx.lineTo(ox + rp[k][0] * dw, oy + rp[k][1] * dh);
        ctx.closePath();

        ctx.fillStyle = 'rgba(245,158,11,.14)';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#f59e0b';
        ctx.stroke();

        // 区域名（canvas 能用系统字体，中文正常显示）
        const nm = r.name || `区域${r.id}`;
        ctx.font = '12px MapleMono, ui-monospace, Consolas, monospace';
        const nw = ctx.measureText(nm).width;
        const nx = ox + rp[0][0] * dw, ny = oy + rp[0][1] * dh;
        ctx.fillStyle = 'rgba(180,83,9,.92)';
        ctx.fillRect(nx, ny, nw + 8, 16);
        ctx.fillStyle = '#fff';
        ctx.fillText(nm, nx + 4, ny + 12);

        ctx.lineWidth = 2;
        ctx.font = '12px MapleMono, ui-monospace, Consolas, monospace';
      }
    }

    if (showTracks) drawTrackLines(ctx, frameIndex, ox, oy, dw, dh, false);

    boxes.forEach((b, i) => {
      const state = b.track_state || '';
      const isTentative = state === 'tentative';
      const isStatic = state === 'static';
      const tracked = isTentative || isStatic;
      // 只有 confirmed 且 alert_allowed 的框才算“侵入”；tentative/static
      // 保留在画面中作为证据，但不参与入侵计数、不告警。
      const inside = !tracked && b.alert_allowed !== false && i < count;
      const x = ox + b.x1 * dw, y = oy + b.y1 * dh;
      const w = (b.x2 - b.x1) * dw, h = (b.y2 - b.y1) * dh;

      ctx.setLineDash(tracked ? [6, 4] : []);
      if (tracked) {
        ctx.strokeStyle = isStatic ? '#94a3b8' : '#f59e0b';
      } else {
        ctx.strokeStyle = inside ? '#ef4444' : '#22c55e';
      }
      ctx.strokeRect(x, y, w, h);

      const prefix = isTentative ? '暂定 ' : isStatic ? '静态 ' : '';
      const label = prefix + b.score.toFixed(2) + (inside ? ' 侵入' : '');
      const tw = ctx.measureText(label).width;
      if (tracked) {
        ctx.fillStyle = isStatic ? 'rgba(100,116,139,.92)' : 'rgba(245,158,11,.92)';
      } else {
        ctx.fillStyle = inside ? 'rgba(239,68,68,.88)' : 'rgba(34,197,94,.88)';
      }
      ctx.fillRect(x, Math.max(0, y - 15), tw + 8, 15);
      ctx.fillStyle = '#fff';
      ctx.fillText(label, x + 4, Math.max(11, y - 4));
      ctx.setLineDash([]);
    });
  }

  /* ---------- 轨迹：用后端 detections 的 track_id / track_state 重建路径 ---------- */
  const TRACK_COLORS = ['#22d3ee', '#f472b6', '#a3e635', '#facc15', '#c084fc', '#2dd4bf', '#fb7185', '#93c5fd'];

  function buildTrackSegments() {
    const segments = [];
    const active = new Map();
    const sorted = [...frames].sort((a, b) => a.frame_index - b.frame_index);
    for (const f of sorted) {
      const boxes = boxesByFrame.get(f.frame_index) || [];
      for (const b of boxes) {
        if (b.track_id == null) continue;
        const tid = Number(b.track_id);
        const state = b.track_state || '';
        const mode = (f.state && f.state.mode) || '';
        let seg = active.get(tid);
        const reset = !seg ||
          f.frame_index - seg.lastFrame > 4 ||
          ((seg.lastState === 'confirmed' || seg.lastState === 'static') && state === 'tentative') ||
          (seg.lastMode && mode && seg.lastMode !== mode);
        if (reset) {
          seg = {
            track_id: tid,
            points: [],
            lastFrame: -1,
            lastState: '',
            lastMode: '',
            color: TRACK_COLORS[segments.length % TRACK_COLORS.length],
          };
          segments.push(seg);
          active.set(tid, seg);
        }
        seg.points.push({
          frame_index: f.frame_index,
          cx: (b.x1 + b.x2) / 2,
          cy: (b.y1 + b.y2) / 2,
        });
        seg.lastFrame = f.frame_index;
        seg.lastState = state;
        if (mode) seg.lastMode = mode;
      }
    }
    return segments.filter((s) => s.points.length >= 2);
  }

  function getTrackSegments() {
    if (!trackSegmentsCache) trackSegmentsCache = buildTrackSegments();
    return trackSegmentsCache;
  }

  function roundedRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function drawTrackArrow(ctx, x1, y1, x2, y2, color, size) {
    if (Math.hypot(x2 - x1, y2 - y1) < 0.5) return;
    const ang = Math.atan2(y2 - y1, x2 - x1);
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - size * Math.cos(ang - 0.44), y2 - size * Math.sin(ang - 0.44));
    ctx.lineTo(x2 - size * Math.cos(ang + 0.44), y2 - size * Math.sin(ang + 0.44));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  function drawTrackLines(ctx, frameIndex, ox, oy, dw, dh, compact = false) {
    if (!showTracks || frameIndex == null) return;
    const segments = getTrackSegments();
    if (!segments.length) return;
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const seg of segments) {
      const pts = seg.points.filter((p) => p.frame_index <= frameIndex);
      if (pts.length < 2) continue;
      const xy = pts.map((p) => ({ x: ox + p.cx * dw, y: oy + p.cy * dh }));
      const path = new Path2D();
      path.moveTo(xy[0].x, xy[0].y);
      if (xy.length === 2) {
        path.lineTo(xy[1].x, xy[1].y);
      } else {
        // 二次贝塞尔中点平滑，降低逐帧检测抖动带来的折线感。
        for (let i = 1; i < xy.length - 1; i++) {
          const mx = (xy[i].x + xy[i + 1].x) / 2;
          const my = (xy[i].y + xy[i + 1].y) / 2;
          path.quadraticCurveTo(xy[i].x, xy[i].y, mx, my);
        }
        path.lineTo(xy[xy.length - 1].x, xy[xy.length - 1].y);
      }
      // 不再加深色/黑色描边：直接使用彩色线条 + 白色圆点。
      ctx.strokeStyle = seg.color;
      ctx.globalAlpha = compact ? 0.85 : 0.92;
      ctx.lineWidth = compact ? 1.6 : 3;
      ctx.stroke(path);
      ctx.globalAlpha = 1;

      // 方向箭头：只在当前帧仍活动的轨迹上画，避免多条历史轨迹箭头堆在一起
      if (!compact && pts.length >= 2 && pts[pts.length - 1].frame_index === frameIndex) {
        const p1 = pts[pts.length - 2];
        const p2 = pts[pts.length - 1];
        const ax = ox + p1.cx * dw;
        const ay = oy + p1.cy * dh;
        const bx = ox + p2.cx * dw;
        const by = oy + p2.cy * dh;
        drawTrackArrow(ctx, ax, ay, ax + (bx - ax) * 0.86, ay + (by - ay) * 0.86, seg.color, compact ? 2.4 : 3.5);
      }

      const last = pts[pts.length - 1];
      const lx = ox + last.cx * dw;
      const ly = oy + last.cy * dh;
      ctx.beginPath();
      ctx.arc(lx, ly, compact ? 2.2 : 5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, .95)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(lx, ly, compact ? 1.3 : 3.2, 0, Math.PI * 2);
      ctx.fillStyle = seg.color;
      ctx.fill();
      // 只在当前帧仍活动（终点就在当前帧）的轨迹旁显示标签，
      // 避免历史轨迹的末端全部堆着编号；标签用「轨迹 N」+ 彩色圆角底。
      if (!compact && last.frame_index === frameIndex) {
        const label = `轨迹 ${seg.track_id}`;
        const fs = 11;
        ctx.font = `700 ${fs}px MapleMono, ui-monospace, Consolas, monospace`;
        ctx.textBaseline = 'middle';
        const tw = ctx.measureText(label).width;
        const pillW = tw + 14;
        const pillH = 20;
        const cw = ctx.canvas.width || 320;
        const ch = ctx.canvas.height || 200;
        let tx = lx + 9;
        let ty = ly - pillH - 9;
        if (tx + pillW > cw - 4) tx = lx - pillW - 9;
        tx = Math.max(4, Math.min(cw - pillW - 4, tx));
        ty = Math.max(4, Math.min(ch - pillH - 4, ty));
        roundedRectPath(ctx, tx, ty, pillW, pillH, 9);
        ctx.fillStyle = seg.color;
        ctx.fill();
        ctx.fillStyle = '#0b1220';
        ctx.fillText(label, tx + 7, ty + pillH / 2 + 0.5);
      }
    }
    ctx.restore();
  }

  /* ---------------------------------------------------------- 静态图片 */
  if (!isVideo) {
    const still = $('#still');
    // 图片任务很快，但上传后立刻跳转时可能还没跑完；这里轮询到终态再刷新，
    // 避免直接请求 /frames/0 得到 404 或停留在空结果。
    if (task.status === 'pending' || task.status === 'running') {
      badge.textContent = '图片检测中…';
      const timer = setInterval(async () => {
        try {
          const t = await api(`/detect-tasks/${task.id}`);
          if (['succeeded', 'failed', 'timeout', 'cancelled'].includes(t.status)) {
            clearInterval(timer);
            if (t.status === 'succeeded') location.reload();
            else toast('图片检测未成功：' + (t.error_message || t.status), true);
          }
        } catch {
          clearInterval(timer);
        }
      }, 400);
      return;
    }
    const firstIdx = frames.length ? frames[0].frame_index : 0;
    redraw = () => {
      if (still.naturalWidth) renderFrameBoxes(firstIdx, still.naturalWidth, still.naturalHeight);
    };
    try {
      still.src = await blobUrl(`/media/${task.media_id}/frames/${firstIdx}`);
      still.onload = redraw;
    } catch (err) {
      fitBox.innerHTML = `<div class="empty" style="color:#aab">${esc(err.message)}</div>`;
    }
    window.addEventListener('resize', () => redraw());
    return;
  }

  /* ---------------------------------------------------------- 视频 */
  const vid = $('#vid');
  const seek = $('#seek');
  const fillEl = $('#seekFill');
  const knob = $('#seekKnob');
  const clock = $('#clock');
  const btnPlay = $('#btnPlay');
  let durationMs = media.duration_ms || 0;
  let currentFrame = frames.length ? frames[0].frame_index : 0;
  let drawn = false;   // 首帧是否已经绘制过（见 updateOverlay 里的说明）

  function showVideoError(detail) {
    badge.textContent = '';
    fitBox.innerHTML = `
      <div style="padding:34px 20px;text-align:center;color:#cbd5e1">
        <div style="font-size:14px;margin-bottom:6px">浏览器无法播放该视频</div>
        <div style="font-size:12px;color:#94a3b8;line-height:1.7">
          ${esc(detail)}<br>
          常见原因：① 文件是 <b>MPEG-4 Part 2（mp4v）</b> 编码，Chromium 内核不支持；
          ② 文件损坏或下载不完整。<br>
          转码建议：<code style="color:#e2e8f0">ffmpeg -i in.mp4 -c:v libx264 -pix_fmt yuv420p out.mp4</code>
        </div>
      </div>`;
  }

  /** 把 MediaError 翻译成人话——只有它才是"真的解不了"的权威信号 */
  function mediaErrorText(err) {
    if (!err) return '未知错误。';
    switch (err.code) {
      case 1: return '播放被中止（MEDIA_ERR_ABORTED）。';
      case 2: return '网络错误，文件读取中断（MEDIA_ERR_NETWORK）。';
      case 3: return '解码失败，文件可能损坏（MEDIA_ERR_DECODE）。';
      case 4: return '浏览器不支持这种编码（MEDIA_ERR_SRC_NOT_SUPPORTED）。';
      default: return `未知错误（code=${err.code}）。`;
    }
  }

  badge.textContent = '正在加载视频…';
  try {
    vid.src = await blobUrl(`/media/${task.media_id}/video`);
  } catch (err) {
    fitBox.innerHTML = `<div class="empty" style="color:#aab">视频加载失败：${esc(err.message)}</div>`;
    return;
  }

  // ⚠️ 定时器**只做"慢"的提示，不断言"无法播放"**。
  // 实测踩过：headless 的虚拟时间会快进定时器，30MB 的 blob 还在解码时就触发，
  // 于是明明能播也被判成"浏览器无法播放"。权威信号只有 video 的 error 事件。
  const slowTimer = setTimeout(() => {
    if (!vid.videoWidth) badge.textContent = '视频加载较慢，仍在等待…';
  }, 8000);

  vid.addEventListener('loadedmetadata', () => clearTimeout(slowTimer), { once: true });
  vid.addEventListener('error', () => {
    clearTimeout(slowTimer);
    showVideoError(mediaErrorText(vid.error));
  }, { once: true });

  /** 找时间上最接近当前播放位置的"已处理帧" */
  function nearestFrame(ms) {
    let best = null, bestD = Infinity;
    for (const f of frames) {
      if (f.frame_ts_ms == null) continue;
      const d = Math.abs(f.frame_ts_ms - ms);
      if (d < bestD) { bestD = d; best = f; }
    }
    return best;
  }

  function updateOverlay(force = false) {
    if (!vid.videoWidth) return;
    const ms = vid.currentTime * 1000;
    const f = nearestFrame(ms);

    // 处理中：播放头落到"还没处理到"的时间段时，不要拿最近邻的框硬套（会张冠李戴），
    // 只画警戒区域。容差取一个抽帧间隔 × 0.9。
    let target = null;
    if (f) {
      const strideMs = stride * (1000 / (Number(media.fps) || 25));
      const near = f.frame_ts_ms != null && Math.abs(f.frame_ts_ms - ms) <= strideMs * 0.9;
      if (near) target = f.frame_index;
    }

    // 不能只用"帧号变了"来判断是否重绘：currentFrame 初始就是第一帧，
    // 首次调用会因"没变化"而跳过，导致首帧框画不出来、角标停在"正在加载视频…"。
    if (force || !drawn || target !== currentFrame) {
      currentFrame = target;
      if (target == null && LIVE.running) {
        badge.textContent = `实时 ${LIVE.processed}${LIVE.total ? '/' + LIVE.total : ''} 帧 · 当前时间点尚未处理`;
      }
      renderFrameBoxes(target, vid.videoWidth, vid.videoHeight);
      drawn = true;
    }
  }

  function updateProgress() {
    const total = durationMs || (vid.duration ? vid.duration * 1000 : 0);
    const pct = total ? Math.min(100, (vid.currentTime * 1000 / total) * 100) : 0;
    fillEl.style.width = pct + '%';
    knob.style.left = pct + '%';
    clock.textContent = `${fmtClock(vid.currentTime * 1000)} / ${fmtClock(total)}`;
    updateBufferBar();
  }

  vid.addEventListener('loadedmetadata', () => {
    clearTimeout(slowTimer);
    if (!durationMs && vid.duration) durationMs = vid.duration * 1000;
    clock.textContent = `00:00 / ${fmtClock(durationMs)}`;
    updateProgress();
    updateOverlay();

    // 从报警卡片进入时，停在对应报警帧，不自动播放。
    if (initialFrame != null) {
      const tf = frames.find((f) => f.frame_index === initialFrame);
      if (tf) {
        const targetMs = tf.frame_ts_ms != null
          ? Number(tf.frame_ts_ms)
          : (initialFrame / (Number(media.fps) || 25)) * 1000;
        const maxMs = (vid.duration ? vid.duration * 1000 : durationMs) || targetMs;
        LIVE.waiting = false;
        vid.pause();
        vid.currentTime = Math.max(0, Math.min(targetMs, maxMs)) / 1000;
        currentFrame = initialFrame;
        updateProgress();
        updateOverlay(true);
        if (badge) badge.textContent = `已定位到报警帧 ${initialFrame}`;
        btnPlay.textContent = '播放';
        return;
      }
    }

    // ---- 自动播放 ----
    // 浏览器策略：静音才允许自动播放（本项目的视频没有音轨，静音无感）
    vid.muted = true;
    if (LIVE.running && LIVE.frontierMs <= 0) {
      // 一帧都还没处理完：先别播，否则会把未处理的片段播出去（虽然马上会被暂停）
      LIVE.waiting = true;
      refreshLiveBadge();
      vid.pause();
      return;
    }
    const p = vid.play();
    if (p && p.catch) {
      p.catch(() => {
        // 被拦截时退回手动，并提示
        btnPlay.textContent = '播放';
        toast('浏览器拦截了自动播放，请点「播放」');
      });
    }
  });
  vid.addEventListener('timeupdate', () => { updateProgress(); checkFrontier(); updateOverlay(); syncPlayBtn(); });
  // 按钮文案按实际状态推导，避免 play/pause/ended 的事件顺序问题
  function syncPlayBtn() {
    btnPlay.textContent = vid.ended ? '重播' : (vid.paused ? '播放' : '暂停');
  }
  vid.addEventListener('play', syncPlayBtn);
  vid.addEventListener('pause', syncPlayBtn);
  vid.addEventListener('ended', syncPlayBtn);
  vid.addEventListener('seeked', () => { updateOverlay(); updateProgress(); syncPlayBtn(); });

  // 播放守卫：用 requestAnimationFrame 同时做两件事：
  // 1) 检查 "已处理边界"（不能只靠 timeupdate，它只有 ~4Hz）；
  // 2) 按当前 video.currentTime 重算/重绘检测框。
  //    不能只在 timeupdate 里 updateOverlay：25fps 视频下 timeupdate 约 4Hz，
  //    框会落后 5–6 帧（约 200–250ms），看起来就像"框追不上目标"。
  let guardRaf = 0;
  function guardTick() {
    checkFrontier();
    updateOverlay();
    updateProgress();
    guardRaf = requestAnimationFrame(guardTick);
  }
  function startGuard() {
    if (!guardRaf) guardRaf = requestAnimationFrame(guardTick);
  }
  function stopGuard() {
    if (guardRaf) { cancelAnimationFrame(guardRaf); guardRaf = 0; }
  }
  vid.addEventListener('play', startGuard);
  vid.addEventListener('pause', stopGuard);
  vid.addEventListener('ended', stopGuard);

  btnPlay.onclick = () => {
    if (vid.ended) { vid.currentTime = 0; vid.play().catch(() => {}); return; }
    if (vid.paused) vid.play().catch(() => toast('无法播放', true));
    else vid.pause();
  };

  const frameMs = 1000 / (Number(media.fps) || 25);
  function stepFrame(direction, quiet = true) {
    if (!vid) return false;
    const curMs = vid.currentTime * 1000;
    let target = curMs + direction * frameMs;
    if (direction > 0) target = clampToFrontier(target, quiet);
    target = Math.max(0, target);
    const endMs = Number.isFinite(vid.duration) ? vid.duration * 1000 : durationMs;
    if (endMs > 0) target = Math.min(endMs, target);
    if (Math.abs(target - curMs) < 0.5) return false;
    vid.pause();
    vid.currentTime = target / 1000;
    updateProgress();
    updateOverlay(true);
    return true;
  }

  /**
   * 上一帧 / 下一帧：短按单步；长按先停 330ms，再连续步进，
   * 步进间隔从 230ms 逐步缩短到 45ms（速度渐变加快），松开即停。
   */
  function bindStepButton(btn, direction) {
    if (!btn) return;
    let delayTimer = 0;
    let repeatTimer = 0;
    let holding = false;
    let suppressClick = false;
    let interval = 230;
    const clear = () => {
      clearTimeout(delayTimer);
      clearTimeout(repeatTimer);
      delayTimer = 0;
      repeatTimer = 0;
    };
    const release = () => {
      if (!holding) return;
      holding = false;
      clear();
      btn.classList.remove('is-holding');
      // pointerup 之后浏览器还会派发一次 click；等它过去再恢复键盘 click。
      setTimeout(() => { suppressClick = false; }, 0);
    };
    const repeat = () => {
      if (!holding) return;
      stepFrame(direction);
      interval = Math.max(45, interval * 0.82);
      repeatTimer = setTimeout(repeat, interval);
    };
    btn.addEventListener('pointerdown', (e) => {
      if (e.button != null && e.button !== 0) return;
      if (holding) return;
      e.preventDefault();
      suppressClick = true;
      holding = true;
      interval = 230;
      btn.classList.add('is-holding');
      // 按下立即走一帧，短按体验和原来一致。
      stepFrame(direction);
      delayTimer = setTimeout(() => {
        if (!holding) return;
        delayTimer = 0;
        repeat();
      }, 330);
      try { btn.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
    });
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', release);
    btn.addEventListener('click', (e) => {
      if (suppressClick) { suppressClick = false; e.preventDefault(); return; }
      stepFrame(direction);
    });
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  bindStepButton($('#btnPrevFrame'), -1);
  bindStepButton($('#btnNextFrame'), 1);

  // 进度条：点击/拖动跳看（手动跳转会停止"跟随处理进度"）
  let dragging = false;
  function seekTo(clientX) {
    const r = seek.getBoundingClientRect();
    const pct = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    const total = durationMs || (vid.duration ? vid.duration * 1000 : 0);
    if (total) vid.currentTime = clampToFrontier(pct * total) / 1000;
  }
  seek.addEventListener('mousedown', (e) => {
    dragging = true;
    vid.pause();
    seekTo(e.clientX);
    e.preventDefault();
  });
  window.addEventListener('mousemove', (e) => { if (dragging) seekTo(e.clientX); });
  window.addEventListener('mouseup', () => { dragging = false; });

  /* ---------- 进度条悬停缩略图（视频网站式 seek preview） ---------- */
  const seekPreview = $('#seekPreview');
  const previewCanvas = $('#seekPreviewCanvas');
  const previewTimeEl = $('#seekPreviewTime');
  const previewFrameEl = $('#seekPreviewFrame');
  // 预览窗改为 fixed 并挂到 body：底部进度条和右侧帧滑块共用同一个预览浮层。
  if (seekPreview) document.body.appendChild(seekPreview);
  let previewVideo = null;
  let previewHover = false;
  let previewTargetMs = 0;
  let previewSeeking = false;
  let previewPendingMs = null;
  let previewGuardTimer = 0;

  function ensurePreviewVideo() {
    if (previewVideo) return previewVideo;
    const pv = document.createElement('video');
    pv.muted = true;
    pv.playsInline = true;
    pv.preload = 'auto';
    pv.src = vid.currentSrc || vid.src;
    pv.style.display = 'none';
    pv.setAttribute('aria-hidden', 'true');
    pv.addEventListener('seeked', onPreviewSeeked);
    pv.addEventListener('loadedmetadata', () => {
      previewSeeking = false;
      if (previewHover) requestPreviewFrame(previewTargetMs);
    });
    pv.addEventListener('error', () => { if (seekPreview) seekPreview.hidden = true; });
    previewVideo = pv;
    // 放进 DOM 让浏览器可以提前解码/缓存，避免首次悬停才开始加载。
    document.body.appendChild(pv);
    return pv;
  }

  function previewFrameLabel(ms) {
    const f = nearestFrame(ms);
    if (f) return `帧 ${f.frame_index}`;
    return `帧 ${Math.round(ms / 1000 * (Number(media.fps) || 25))}`;
  }

  function drawPreviewFrame() {
    if (!previewVideo || !previewCanvas) return;
    const W = previewCanvas.width;
    const H = previewCanvas.height;
    const ctx = previewCanvas.getContext('2d');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    const sw = previewVideo.videoWidth;
    const sh = previewVideo.videoHeight;
    let ox = 0, oy = 0, dw = W, dh = H;
    if (sw && sh) {
      const scale = Math.min(W / sw, H / sh);
      dw = sw * scale;
      dh = sh * scale;
      ox = (W - dw) / 2;
      oy = (H - dh) / 2;
      ctx.drawImage(previewVideo, ox, oy, dw, dh);
    }
    const ms = Math.max(0, previewVideo.currentTime * 1000);
    // 带框缩略图：跟随主播放器的区域/检测框/轨迹状态显示样式。
    const pf = nearestFrame(ms);
    if (pf && sw && sh) {
      const f = frames.find((x) => x.frame_index === pf.frame_index);
      const count = f ? (f.intrusion_count || 0) : 0;
      ctx.save();
      if (showRegions) {
        for (const r of regionList) {
          const rp = r.points;
          if (!rp || rp.length < 3) continue;
          ctx.beginPath();
          ctx.moveTo(ox + rp[0][0] * dw, oy + rp[0][1] * dh);
          for (let k = 1; k < rp.length; k++) ctx.lineTo(ox + rp[k][0] * dw, oy + rp[k][1] * dh);
          ctx.closePath();
          ctx.fillStyle = 'rgba(245, 158, 11, .15)';
          ctx.fill();
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }
      if (showTracks) drawTrackLines(ctx, pf.frame_index, ox, oy, dw, dh, true);
      const pboxes = collapseGhostBoxes(boxesByFrame.get(pf.frame_index) || []);
      ctx.font = '9px MapleMono, ui-monospace, Consolas, monospace';
      ctx.textBaseline = 'top';
      pboxes.forEach((b, i) => {
        const state = b.track_state || '';
        const isTentative = state === 'tentative';
        const isStatic = state === 'static';
        const tracked = isTentative || isStatic;
        const inside = !tracked && b.alert_allowed !== false && i < count;
        const x = ox + b.x1 * dw;
        const y = oy + b.y1 * dh;
        const bw = Math.max(1, (b.x2 - b.x1) * dw);
        const bh = Math.max(1, (b.y2 - b.y1) * dh);
        ctx.setLineDash(tracked ? [3, 2] : []);
        ctx.strokeStyle = tracked ? (isStatic ? '#cbd5e1' : '#fb923c') : (inside ? '#ef4444' : '#22c55e');
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, bw, bh);
        if (typeof b.score === 'number') {
          const prefix = isTentative ? '暂定 ' : isStatic ? '静态 ' : '';
          const label = prefix + b.score.toFixed(2) + (inside ? ' 侵入' : '');
          const tw = ctx.measureText(label).width;
          const lx = Math.max(0, Math.min(W - tw - 4, x));
          const ly = Math.max(0, y - 11);
          ctx.fillStyle = tracked
            ? (isStatic ? 'rgba(100, 116, 139, .92)' : 'rgba(245, 158, 11, .92)')
            : (inside ? 'rgba(239, 68, 68, .92)' : 'rgba(34, 197, 94, .92)');
          ctx.fillRect(lx, ly, tw + 4, 10);
          ctx.fillStyle = '#fff';
          ctx.fillText(label, lx + 2, ly + 1);
        }
      });
      ctx.setLineDash([]);
      ctx.restore();
    }
    if (previewTimeEl) previewTimeEl.textContent = fmtClock(ms);
    if (previewFrameEl) previewFrameEl.textContent = previewFrameLabel(ms);
  }

  function onPreviewSeeked() {
    previewSeeking = false;
    clearTimeout(previewGuardTimer);
    drawPreviewFrame();
    // 不排队每次 mousemove 的中间位置，只追最新目标；最多等待一次 seek。
    if (previewPendingMs != null) {
      const next = previewPendingMs;
      previewPendingMs = null;
      if (previewHover) applyPreviewSeek(next);
    }
  }

  function applyPreviewSeek(ms) {
    const pv = ensurePreviewVideo();
    if (pv.readyState < 1) {
      previewPendingMs = ms;
      return;
    }
    const total = durationMs || (vid.duration ? vid.duration * 1000 : 0);
    let target = Math.max(0, Math.min(ms, total || ms));
    if (LIVE.running) target = Math.min(target, Math.max(0, LIVE.frontierMs));
    const curMs = pv.currentTime * 1000;
    if (Math.abs(target - curMs) < 1) {
      previewSeeking = false;
      previewPendingMs = null;
      drawPreviewFrame();
      return;
    }
    previewSeeking = true;
    previewPendingMs = null;
    clearTimeout(previewGuardTimer);
    previewGuardTimer = setTimeout(() => {
      if (previewSeeking) {
        previewSeeking = false;
        drawPreviewFrame();
      }
    }, 350);
    try {
      pv.currentTime = target / 1000;
    } catch {
      previewSeeking = false;
      clearTimeout(previewGuardTimer);
    }
  }

  function requestPreviewFrame(ms) {
    if (!seekPreview || seekPreview.hidden) return;
    previewTargetMs = ms;
    const pv = ensurePreviewVideo();
    if (pv.readyState < 1) {
      previewPendingMs = ms;
      return;
    }
    if (previewSeeking) {
      // 正在 seek：只记住最新位置，等 seeked 后直接跳到最新，不排队旧位置。
      previewPendingMs = ms;
      return;
    }
    applyPreviewSeek(ms);
  }

  function positionPreview(clientX, anchorTop) {
    if (!seekPreview) return;
    const pw = seekPreview.offsetWidth || 168;
    const ph = seekPreview.offsetHeight || 150;
    const half = pw / 2 + 8;
    const left = Math.min(window.innerWidth - half, Math.max(half, clientX));
    const top = Math.max(8, anchorTop - ph - 8);
    seekPreview.style.left = `${left}px`;
    seekPreview.style.top = `${top}px`;
  }

  function showPreviewAt(ms, clientX, anchorTop) {
    if (!seekPreview) return;
    previewHover = true;
    seekPreview.hidden = false;
    positionPreview(clientX, anchorTop);
    if (previewTimeEl) previewTimeEl.textContent = fmtClock(ms);
    if (previewFrameEl) previewFrameEl.textContent = previewFrameLabel(ms);
    requestPreviewFrame(ms);
  }

  // 右侧「报警帧 / 全部处理帧」区间滑块的悬停入口；与底部进度条共用预览。
  function showFramePreview(ms, clientX, anchorTop) {
    showPreviewAt(ms, clientX, anchorTop);
  }

  function showSeekPreview(e) {
    if (!seekPreview || (!durationMs && !vid.duration)) return;
    const r = seek.getBoundingClientRect();
    const pct = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const total = durationMs || (vid.duration ? vid.duration * 1000 : 0);
    showPreviewAt(pct * total, e.clientX, r.top - 4);
  }

  function hideSeekPreview() {
    previewHover = false;
    previewPendingMs = null;
    if (seekPreview) seekPreview.hidden = true;
  }

  if (seekPreview) {
    seek.addEventListener('pointerenter', showSeekPreview);
    seek.addEventListener('pointermove', showSeekPreview);
    seek.addEventListener('pointerleave', hideSeekPreview);
    seek.addEventListener('pointercancel', hideSeekPreview);
    // 兼容只派发 mouse 事件的窗口/输入方式；与 pointer 回调重复触发时 35ms 防抖。
    seek.addEventListener('mouseenter', showSeekPreview);
    seek.addEventListener('mousemove', showSeekPreview);
    seek.addEventListener('mouseleave', hideSeekPreview);
    // 某些窗口消息/嵌入浏览器只在 window 上派发 mousemove；按坐标再判断一次。
    window.addEventListener('mousemove', (e) => {
      const r = seek.getBoundingClientRect();
      const inside = e.clientX >= r.left && e.clientX <= r.right &&
        e.clientY >= r.top && e.clientY <= r.bottom;
      if (inside) showSeekPreview(e);
      else if (previewHover) {
        const overScrubber = [...document.querySelectorAll('.frame-scrub')].some((el) => {
          const q = el.getBoundingClientRect();
          return e.clientX >= q.left && e.clientX <= q.right && e.clientY >= q.top && e.clientY <= q.bottom;
        });
        if (!overScrubber) hideSeekPreview();
      }
    });
  }
  // 提前初始化预览视频，首次悬停直接 seek，不必等第二个视频加载元数据。
  ensurePreviewVideo();

  // 帧区间进度条：拖动时跳转到对应帧（上方画面同步显示）
  jumpToFrame = (f) => {
    if (!f || f.frame_ts_ms == null) { toast('该帧没有时间戳', true); return; }
    // 选帧后**保持暂停**，方便停在画面上看框和区域
    vid.pause();
    vid.currentTime = clampToFrontier(Number(f.frame_ts_ms)) / 1000;
    updateOverlay(true);
  };

  redraw = () => {
    if (vid.videoWidth) renderFrameBoxes(currentFrame, vid.videoWidth, vid.videoHeight);
  };
  window.addEventListener('resize', () => redraw());

  /* ---------------- 方案 A：处理中实时叠加（就地播放器，不另开预览） ---------------- */

  function refreshLiveBadge() {
    if (!LIVE.running) return;
    badge.textContent =
      `实时 ${LIVE.processed}${LIVE.total ? '/' + LIVE.total : ''} 帧` +
      ` · 可播放到 ${fmtClock(LIVE.frontierMs)}` +
      (LIVE.waiting ? ' · 缓冲中…' : '');
  }


  let chipsQueued = false;
  function scheduleChips() {
    if (chipsQueued) return;
    chipsQueued = true;
    requestAnimationFrame(() => { chipsQueued = false; renderChips(); });
  }

  /** 进度条上的"已处理区间"（浅色缓冲条）：处理中只能播到这里 */
  function updateBufferBar() {
    const el = $('#seekBuffer');
    if (!el) return;
    const total = durationMs || (vid.duration ? vid.duration * 1000 : 0);
    const pct = total && LIVE.running ? Math.min(100, (LIVE.frontierMs / total) * 100) : 100;
    el.style.width = pct + '%';
  }

  /** 播到已处理边界就暂停等待（像视频网站缓冲） */
  function checkFrontier() {
    if (!LIVE.running || !vid.duration) return;
    if (vid.currentTime * 1000 >= LIVE.frontierMs - 30 && !LIVE.waiting) {
      LIVE.waiting = true;
      vid.pause();
      // 播放头可能刚好越过边界（rAF 也有 <1 帧的粒度），回退到最后一张已处理帧，
      // 否则暂停画面里会有一个"没有框"的目标，看起来像漏检
      if (LIVE.frontierMs > 0 && vid.currentTime * 1000 > LIVE.frontierMs) {
        vid.currentTime = LIVE.frontierMs / 1000;
      }
      refreshLiveBadge();
    }
  }

  /** 跳转钳制：处理中不允许跳到还没处理的位置 */
  function clampToFrontier(ms, quiet = false) {
    if (!LIVE.running) return ms;
    if (ms > LIVE.frontierMs) {
      if (!quiet) toast('该位置还在处理，已跳到最新已处理处', true);
      return LIVE.frontierMs;
    }
    return ms;
  }

  /** 同步基本信息卡里的处理帧数 / 进度条（处理中实时调用）。 */
  function syncBasicProgress(count) {
    const n = Math.max(0, Number(count) || 0);
    const total = Number(media.total_frames || 0);
    const pct = total > 0 ? Math.min(100, (n / total) * 100) : 0;
    const kf = $('#kvFrames'); if (kf) kf.textContent = n;
    const kt = $('#kvFramesTotal'); if (kt) kt.textContent = total ? `/ ${total} 帧` : '/ — 帧';
    const kp = $('#kvProgressFill'); if (kp) kp.style.width = `${pct.toFixed(1)}%`;
    const kpc = $('#kvPct'); if (kpc) kpc.textContent = fmtMetricPct(pct);
  }

  /** 收尾时同步基本信息卡全部处理指标（耗时/推理/平均推理）。 */
  function updateBasicMetrics(t) {
    if (!t) return;
    const processed = Number(t.frames_processed ?? frames.length ?? 0);
    syncBasicProgress(processed);
    const elapsed = t.elapsed_ms;
    const infer = t.inference_ms_total;
    const ke = $('#kvElapsed'); if (ke) ke.textContent = fmtMetricTime(elapsed);
    const ker = $('#kvElapsedRaw'); if (ker) ker.textContent = elapsed != null ? `${Math.round(Number(elapsed))} ms` : '—';
    const ki = $('#kvInfer'); if (ki) ki.textContent = fmtMetricTime(infer);
    const kir = $('#kvInferRaw'); if (kir) kir.textContent = infer != null ? `${Math.round(Number(infer))} ms` : '—';
    const ka = $('#kvAvgInfer');
    if (ka) ka.textContent = (infer != null && processed > 0) ? `${(Number(infer) / processed).toFixed(2)} ms` : '—';
    const inferPct = (elapsed != null && Number(elapsed) > 0 && infer != null && Number.isFinite(Number(infer)))
      ? Math.max(0, Math.min(100, (Number(infer) / Number(elapsed)) * 100))
      : null;
    const pieArc = $('#kvTimePieArc');
    if (pieArc) pieArc.setAttribute('stroke-dasharray', inferPct != null ? `${inferPct.toFixed(1)} ${(100 - inferPct).toFixed(1)}` : '0 100');
    const piePct = $('#kvTimePiePct');
    if (piePct) piePct.textContent = inferPct != null ? `${inferPct.toFixed(1)}%` : '—';
    const pie = $('#kvTimePie');
    if (pie) {
      const label = inferPct != null
        ? `时间占比：推理 ${inferPct.toFixed(1)}% · 其他 ${(100 - inferPct).toFixed(1)}%`
        : '时间占比：—';
      pie.setAttribute('aria-label', label);
    }
    const tipInfer = $('#kvTimeTipInfer');
    if (tipInfer) tipInfer.textContent = inferPct != null ? `${inferPct.toFixed(1)}%` : '—';
    const tipOther = $('#kvTimeTipOther');
    if (tipOther) tipOther.textContent = inferPct != null ? `${(100 - inferPct).toFixed(1)}%` : '—';
  }

  /** 收到一帧检测结果：并入本地数据 → 刷新区间 → 跟随播放头 */
  function onLiveFrame(m) {
    if (m.frame_index == null) return;
    const entry = {
      frame_index: m.frame_index,
      frame_ts_ms: m.ts_ms,
      target_count: (m.boxes || []).length,
      intrusion_count: (m.region_ids || []).length,
      max_score: (m.boxes || []).reduce((a, b) => Math.max(a, b.score), 0) || null,
    };
    if (!frames.some((x) => x.frame_index === entry.frame_index)) frames.push(entry);
    boxesByFrame.set(m.frame_index, (m.boxes || []).map((b) => ({ ...b, frame_index: m.frame_index })));
    trackSegmentsCache = null;
    LIVE.processed = m.processed || frames.length;
    syncBasicProgress(LIVE.processed);
    LIVE.lastFrameAt = Date.now();
    if (m.total) LIVE.total = m.total;
    refreshLiveBadge();
    scheduleChips();

    // 缓冲边界前移：更新"可播放"区间；如果之前在等，缓冲够 0.8 秒就自动续播
    if (m.ts_ms != null) {
      LIVE.frontierMs = Math.max(LIVE.frontierMs, m.ts_ms);
      updateBufferBar();
      if (LIVE.waiting && LIVE.frontierMs - vid.currentTime * 1000 > 1500) {
        LIVE.waiting = false;
        refreshLiveBadge();
        vid.play().catch(() => {});
      }
    }
    updateOverlay(true);
  }

  /**
   * 处理结束：原地收尾，不重载页面。
   * 重新加载会销毁 video/overlay，造成黑屏并从头播放；这里只补拉最终数据、
   * 更新状态与统计，保留当前视频播放位置和已绘制的框。
   */
  let finalizePromise = null;
  function finishLive(reason) {
    if (LIVE.done) return;
    LIVE.done = true;
    LIVE.running = false;
    const wasWaiting = LIVE.waiting;
    LIVE.waiting = false;
    if (pollTimer) { clearInterval(pollTimer); pollTimer = 0; }
    if (reason === 'error') toast('检测失败，结果可能不完整', true);

    finalizePromise = (async () => {
      let finalTask = null;
      try {
        finalTask = await api(`/detect-tasks/${task.id}`);
        const [finalFrames, finalDets] = await Promise.all([
          api(`/detect-tasks/${task.id}/frames`),
          api(`/detect-tasks/${task.id}/detections`),
        ]);
        // 以数据库最终快照为准；同时保留 WS 已收到但尚未落库的帧，避免闪缺。
        const byIndex = new Map(frames.map((f) => [f.frame_index, f]));
        for (const f of finalFrames) byIndex.set(f.frame_index, f);
        frames.length = 0;
        frames.push(...[...byIndex.values()].sort((a, b) => a.frame_index - b.frame_index));
        const dbBoxes = new Map();
        for (const d of finalDets) {
          if (!dbBoxes.has(d.frame_index)) dbBoxes.set(d.frame_index, []);
          dbBoxes.get(d.frame_index).push(d);
        }
        for (const [idx, bs] of dbBoxes) boxesByFrame.set(idx, bs);
        trackSegmentsCache = null;
        task = finalTask;
      } catch (err) {
        console.warn('[finalize] 最终数据拉取失败，保留当前实时结果', err);
      }

      // 状态、统计、取消按钮原地更新
      const stStatus = finalTask?.status || (reason === 'error' ? 'failed' : 'succeeded');
      const statusEl = $('#taskStatus');
      if (statusEl) statusEl.innerHTML = statusTag(stStatus);
      const cancelBtn = $('#btnCancel');
      if (cancelBtn) cancelBtn.remove();
      if (finalTask) {
        updateBasicMetrics(finalTask);
      }

      // 解除播放边界限制，让当前播放自然继续到结尾
      LIVE.frontierMs = durationMs || media.duration_ms || (vid.duration ? vid.duration * 1000 : LIVE.frontierMs);
      updateBufferBar();
      renderChips();
      updateOverlay(true);
      if (wasWaiting && !vid.ended) vid.play().catch(() => {});
      if (badge) badge.textContent = reason === 'error'
        ? `处理失败 · 已保留 ${frames.length} 帧`
        : `处理完成 · 共 ${frames.length} 帧`;
    })();
    return finalizePromise;
  }

  /** WS 不可用时的降级：轮询任务 + 定期重拉 frames/detections */
  function pollFallback(taskId) {
    let last = -1;
    const timer = setInterval(async () => {
      if (LIVE.done) { clearInterval(timer); return; }
      try {
        const t = await api(`/detect-tasks/${taskId}`);
        if (!LIVE.wsOk) badge.textContent = `已处理 ${t.frames_processed ?? 0} 帧（轮询刷新中）`;
        // 关键：/frames + /detections 是数据库已 commit 的快照，WS 可能已经领先
        // 若干帧（DB 每 50 帧才 commit）。这里必须**合并**，不能整体覆盖/清空，
        // 否则 WS 新帧被清掉，画面上会间歇性缺框。
        if ((t.frames_processed ?? 0) !== last) {
          last = t.frames_processed;
          syncBasicProgress(t.frames_processed ?? 0);
          const all = await api(`/detect-tasks/${taskId}/frames`);
          const dets = await api(`/detect-tasks/${taskId}/detections`);
          const byIndex = new Map(frames.map((f) => [f.frame_index, f]));
          for (const f of all) byIndex.set(f.frame_index, f);
          frames.length = 0;
          frames.push(...[...byIndex.values()].sort((a, b) => a.frame_index - b.frame_index));
          const dbBoxes = new Map();
          for (const d of dets) {
            if (!dbBoxes.has(d.frame_index)) dbBoxes.set(d.frame_index, []);
            dbBoxes.get(d.frame_index).push(d);
          }
          // 已有 WS 框的帧保留 WS 版本；只在缺失时补 DB 版本。
          for (const [idx, bs] of dbBoxes) {
            if (!boxesByFrame.has(idx)) boxesByFrame.set(idx, bs);
          }
          trackSegmentsCache = null;
          renderChips();
        }
        if (['succeeded', 'failed', 'timeout', 'cancelled'].includes(t.status)) {
          clearInterval(timer);
          if (pollTimer === timer) pollTimer = 0;
          finishLive(t.status === 'failed' ? 'error' : 'ok');
        }
      } catch {
        clearInterval(timer);
      }
      updateBufferBar();
      updateOverlay(true);
    }, 2000);
    pollTimer = timer;
  }

  function startLive(taskId) {
    LIVE.running = true;
    LIVE.processed = frames.length;
    refreshLiveBadge();

    // 保底刷新：不依赖 WebSocket。每 2 秒拉一次 frames/detections，
    // 保证"新处理的帧/框"一定会出现（WS 只是让它更即时）。
    pollFallback(taskId);

    let fellBack = false;
    const fallback = () => {
      LIVE.wsOk = false;
      if (!fellBack && !LIVE.done) {
        fellBack = true;
        console.warn('[live] WebSocket 不可用，继续用轮询');
      }
    };

    try {
      const wsUrl = `${API_BASE.replace(/^http/, 'ws')}/api/ws/tasks/${taskId}?token=${encodeURIComponent(AUTH.token)}`;
      const ws = new WebSocket(wsUrl);
      let gotFrame = false;
      const watchdog = setTimeout(() => {
        if (!gotFrame && !LIVE.done) {
          console.warn('[live] 8 秒内没有收到任何帧，降级为轮询');
          fallback();
        }
      }, 8000);
      ws.onopen = () => { LIVE.wsOk = true; console.info('[live] WebSocket 已连接', wsUrl); };
      ws.onmessage = (ev) => {
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (m.type === 'ping') return;
        if (m.type === 'started') {
          if (m.total) { LIVE.total = m.total; refreshLiveBadge(); }
          return;
        }
        if (m.type === 'frame') {
          if (!gotFrame) { gotFrame = true; clearTimeout(watchdog); }
          onLiveFrame(m);
          return;
        }
        if (m.type === 'done' || m.type === 'error') {
          finishLive(m.type === 'error' ? 'error' : 'ok');
        }
      };
      ws.onerror = fallback;
      ws.onclose = () => { if (!LIVE.done) fallback(); };
    } catch {
      fallback();
    }
  }

  if (task.status === 'pending' || task.status === 'running') {
    startLive(task.id);
  }
})();
