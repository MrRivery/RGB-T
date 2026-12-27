/* 高级设置：结果级融合 / 模态选择 / tracker / 告警归并 / 检测基础。
 * 特征级 OAFA-lite 目前未接入，只展示状态，不提供假开关。
 */
(async function () {
  await requireAuth();
  if (!AUTH.user || AUTH.user.role !== 'admin') {
    location.replace('home.html');
    return;
  }
  mountTopbar('settings');

  const root = $('#settingsRoot');
  const saveBtn = $('#saveSettings');
  const resetBtn = $('#resetDefaults');
  const dirtyBadge = $('#dirtyBadge');

  let state = null;
  let fields = [];
  let byKey = new Map();
  let baseline = {};
  let values = {};
  let activeGroup = '';
  let engineDefault = 'result';
  const invalidKeys = new Set();

  function fmtValue(f, v) {
    if (f.type === 'bool') return v ? '开启' : '关闭';
    if (f.type === 'select') {
      const o = (f.options || []).find((x) => x.value === v);
      return o ? o.label : String(v);
    }
    return `${v}${f.unit ? ' ' + f.unit : ''}`;
  }

  function engineHtml(data, selected = data.engine.current) {
    const options = data.engine.options || [];
    const result = options.find((o) => o.id === 'result') || options[0] || {};
    const feature = data.engine.feature_level || options.find((o) => o.id === 'feature') || {};
    const readonly = (data.meta.readonly || []).map((r) => (
      r.label === '当前融合引擎'
        ? { ...r, value: featureActive ? '特征级 OAFA-lite' : '结果级融合（result-level）' }
        : r
    ));
    const reqs = feature.requirements || [];
    const resultActive = selected !== 'feature';
    const featureActive = selected === 'feature' && !!feature.available;
    const activeName = resultActive ? (result.name || '结果级融合') : '特征级融合 · OAFA-lite';
    const activeDesc = resultActive ? result.description : (feature.description || '');
    return `
      <section class="card settings-hero">
        <div class="settings-hero-head">
          <div>
            <div class="settings-kicker">融合引擎</div>
            <h2>当前：${esc(activeName)} <span class="tag ok">${featureActive ? '特征级已启用' : '已接入'}</span></h2>
            <p>${esc(activeDesc || '')}</p>
          </div>
          <div class="settings-hero-side">
            <span class="settings-engine-count">${options.length} 个引擎位</span>
            <span class="settings-hero-note">${feature.available ? '结果级保留；特征级已接入，可切换' : '保留结果级，同时为特征级预留位置'}</span>
          </div>
        </div>

        <div class="settings-engine-grid">
          <div class="engine-card ${resultActive ? 'active' : ''}" data-engine="result" role="radio" aria-checked="${resultActive}" tabindex="0">
            <div class="engine-card-top">
              <span class="engine-radio ${resultActive ? 'selected' : ''}" aria-hidden="true"></span>
              <div>
                <div class="engine-name">${esc(result.name || '结果级融合')}</div>
                <div class="engine-badge-row"><span class="tag ${resultActive ? 'ok' : 'mut'}">${resultActive ? '当前启用' : '可切换'}</span><span class="engine-state-note">框结果层融合 · 已接入 pipeline</span></div>
              </div>
            </div>
            <p class="engine-desc">${esc(result.description || '')}</p>
            <div class="engine-foot">${resultActive ? '下方“结果级融合”等参数分组即作用于该引擎。' : '点击切回结果级；旧的默认引擎仍保留。'}</div>
          </div>

          <div class="engine-card ${featureActive ? 'active' : ''} ${feature.available ? '' : 'unavailable'}" data-engine="feature" role="radio" aria-checked="${featureActive}" tabindex="${feature.available ? '0' : '-1'}" ${feature.available ? '' : 'aria-disabled="true"'}>
            <div class="engine-card-top">
              <span class="engine-radio ${featureActive ? 'selected' : ''}" aria-hidden="true"></span>
              <div>
                <div class="engine-name">特征级融合 <span class="engine-sub">OAFA-lite</span></div>
                <div class="engine-badge-row">
                  <span class="tag ${featureActive ? 'ok' : (feature.available ? 'mut' : 'warn')}">${featureActive ? '当前启用' : (feature.available ? '可切换' : '未接入')}</span>
                  <span class="engine-state-note">${feature.available ? 'OAFA-lite · 双流特征级融合' : (feature.weights_present ? '权重存在，但适配器未就绪' : '权重/适配器未就绪')}</span>
                </div>
              </div>
            </div>
            <p class="engine-desc">${esc(feature.available ? (feature.description || '') : (feature.reason || ''))}</p>
            ${reqs.length ? `<details class="engine-more">
              <summary>查看接入要求</summary>
              <ul>${reqs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
            </details>` : ''}
            <div class="engine-foot ${feature.available ? '' : 'muted'}">${feature.available ? '点击切换；仅在 pipeline 走 fusion 模式时使用 OAFA-lite（显式 fusion 或 auto→fusion）。' : '未接入前保持结果级，不提供可点击的假开关。'}</div>
          </div>
        </div>

        <div class="settings-readonly" aria-label="运行环境（只读）">
          <span class="settings-readonly-title">运行环境 · 只读</span>
          ${readonly.map((r) => `<span class="readonly-chip"><b>${esc(r.label)}</b>${esc(r.value)}</span>`).join('')}
        </div>
      </section>`;
  }

  function fieldHtml(f) {
    const id = `sf-${f.key}`;
    const value = values[f.key];
    let control = '';
    if (f.type === 'bool') {
      control = `<label class="ip-switch" for="${id}">
        <input id="${id}" type="checkbox" data-key="${esc(f.key)}" ${value ? 'checked' : ''} />
        <span class="ip-switch-track" aria-hidden="true"></span>
        <span class="ip-switch-text">${value ? '开启' : '关闭'}</span>
      </label>`;
    } else if (f.type === 'select') {
      control = `<select id="${id}" class="setting-input" data-key="${esc(f.key)}">
        ${(f.options || []).map((o) => `<option value="${esc(o.value)}" ${o.value === value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
      </select>`;
    } else {
      const attrs = [];
      if (f.min != null) attrs.push(`min="${esc(f.min)}"`);
      if (f.max != null) attrs.push(`max="${esc(f.max)}"`);
      attrs.push(`step="${esc(f.step != null ? f.step : 'any')}"`);
      control = `<div class="setting-number">
        <input id="${id}" class="setting-input" type="number" inputmode="decimal" data-key="${esc(f.key)}" value="${esc(value ?? '')}" ${attrs.join(' ')} />
        ${f.unit ? `<span class="setting-unit">${esc(f.unit)}</span>` : ''}
      </div>`;
    }
    return `<div class="setting-field" data-field="${esc(f.key)}">
      <div class="setting-field-head">
        <label class="setting-label" for="${id}">${esc(f.label)}</label>
        <span class="setting-changed" hidden>已修改</span>
      </div>
      ${control}
      <div class="setting-help">${esc(f.help)}</div>
      <div class="setting-foot">
        <span>默认 ${esc(fmtValue(f, f.default))}</span>
        <span class="setting-error" hidden></span>
      </div>
    </div>`;
  }

  function groupHtml(g) {
    return `<section class="card settings-group" data-group-panel="${esc(g.id)}" ${g.id === activeGroup ? '' : 'hidden'}>
      <div class="settings-group-head">
        <div>
          <h2>${esc(g.title)}</h2>
          <p>${esc(g.description)}</p>
        </div>
        <span class="settings-group-count">${g.fields.length} 项</span>
      </div>
      <div class="settings-fields">${g.fields.map(fieldHtml).join('')}</div>
    </section>`;
  }

  function render(data) {
    state = data;
    fields = [];
    byKey = new Map();
    baseline = {};
    values = {};
    invalidKeys.clear();
    engineDefault = data.engine.default || 'result';
    for (const g of data.groups) {
      for (const f of g.fields) {
        fields.push(f);
        byKey.set(f.key, f);
        baseline[f.key] = f.value;
        values[f.key] = f.value;
      }
    }
    baseline.fusion_engine = data.engine.current;
    values.fusion_engine = data.engine.current;
    const hashGroup = location.hash.replace(/^#/, '');
    if (!data.groups.some((g) => g.id === activeGroup)) {
      activeGroup = data.groups.some((g) => g.id === hashGroup) ? hashGroup : (data.groups[0]?.id || '');
    }
    const running = Number(data.meta.running_tasks || 0);
    root.innerHTML = engineHtml(data) + `
      <div class="settings-layout">
        <aside class="settings-nav card">
          <div class="settings-nav-title">参数分组</div>
          ${data.groups.map((g) => `<button type="button" class="settings-nav-item ${g.id === activeGroup ? 'active' : ''}" data-group="${esc(g.id)}">
            <span>${esc(g.title)}</span><em>${g.fields.length}</em>
          </button>`).join('')}
          <div class="settings-nav-foot ${running ? 'is-blocked' : ''}">
            <div class="settings-run-line"><span class="settings-run-dot"></span>排队/运行中任务 <b>${running}</b></div>
            <div>${running
              ? '有任务正在运行，保存会被后端拒绝；请等待结束后再试。'
              : '当前没有运行中任务，保存后对新任务/重跑任务生效。'}</div>
          </div>
        </aside>
        <div class="settings-content">
          ${data.groups.map(groupHtml).join('')}
        </div>
      </div>`;
    saveBtn.textContent = '保存并应用';
    updateDirtyState();
  }

  function fieldEl(key) {
    return root.querySelector(`.setting-field[data-field="${key}"]`);
  }

  function updateFieldState(key) {
    const el = fieldEl(key);
    if (!el) return;
    const changed = values[key] !== baseline[key];
    el.classList.toggle('is-dirty', changed);
    const badge = el.querySelector('.setting-changed');
    if (badge) badge.hidden = !changed;
  }

  function updateDirtyState() {
    let dirty = 0;
    for (const f of fields) {
      if (values[f.key] !== baseline[f.key]) dirty += 1;
    }
    if (values.fusion_engine !== baseline.fusion_engine) dirty += 1;
    dirtyBadge.hidden = dirty === 0;
    if (dirty) dirtyBadge.textContent = `有 ${dirty} 项未保存修改`;
    const blocked = dirty === 0 || invalidKeys.size > 0;
    saveBtn.disabled = blocked;
    const differsFromDefaults = fields.some((f) => values[f.key] !== f.default)
      || values.fusion_engine !== engineDefault;
    resetBtn.disabled = !differsFromDefaults && invalidKeys.size === 0;
  }

  function validateField(f, v) {
    if (f.type === 'int' || f.type === 'float') {
      if (typeof v !== 'number' || !Number.isFinite(v)) return '请输入数字';
      if (f.type === 'int' && !Number.isInteger(v)) return '必须是整数';
      if (f.min != null && v < f.min) return `不能小于 ${f.min}`;
      if (f.max != null && v > f.max) return `不能大于 ${f.max}`;
    }
    return '';
  }

  function onFieldEvent(e) {
    const el = e.target.closest('input[data-key], select[data-key]');
    if (!el || !root.contains(el)) return;
    const key = el.dataset.key;
    const f = byKey.get(key);
    if (!f) return;
    let v;
    if (f.type === 'bool') {
      v = el.checked;
      const txt = el.closest('.ip-switch')?.querySelector('.ip-switch-text');
      if (txt) txt.textContent = v ? '开启' : '关闭';
    } else if (f.type === 'select') {
      v = el.value;
    } else {
      v = el.value.trim() === '' ? null : Number(el.value);
    }
    values[key] = v;
    const msg = validateField(f, v);
    const box = fieldEl(key);
    const err = box?.querySelector('.setting-error');
    if (msg) {
      invalidKeys.add(key);
      box?.classList.add('invalid');
      if (err) { err.textContent = msg; err.hidden = false; }
    } else {
      invalidKeys.delete(key);
      box?.classList.remove('invalid');
      if (err) { err.hidden = true; err.textContent = ''; }
    }
    updateFieldState(key);
    updateDirtyState();
  }

  function setDomValue(f) {
    const el = root.querySelector(`[data-key="${f.key}"]`);
    if (!el) return;
    const v = values[f.key];
    if (f.type === 'bool') {
      el.checked = !!v;
      const txt = el.closest('.ip-switch')?.querySelector('.ip-switch-text');
      if (txt) txt.textContent = v ? '开启' : '关闭';
    } else {
      el.value = v ?? '';
    }
    const msg = validateField(f, v);
    const box = fieldEl(f.key);
    const err = box?.querySelector('.setting-error');
    if (msg) {
      invalidKeys.add(f.key);
      box?.classList.add('invalid');
      if (err) { err.textContent = msg; err.hidden = false; }
    } else {
      invalidKeys.delete(f.key);
      box?.classList.remove('invalid');
      if (err) { err.hidden = true; err.textContent = ''; }
    }
    updateFieldState(f.key);
  }

  root.addEventListener('input', onFieldEvent);
  root.addEventListener('change', onFieldEvent);
  root.addEventListener('click', (e) => {
    const engineCard = e.target.closest('.engine-card[data-engine]');
    if (engineCard && state) {
      const id = engineCard.dataset.engine;
      if (!id || (id === 'feature' && !state.engine.feature_level?.available)) return;
      if (values.fusion_engine === id) return;
      values.fusion_engine = id;
      refreshHero();
      updateDirtyState();
      return;
    }
    const btn = e.target.closest('.settings-nav-item');
    if (!btn) return;
    const gid = btn.dataset.group;
    if (!gid || gid === activeGroup) return;
    activeGroup = gid;
    $$('.settings-nav-item', root).forEach((b) => b.classList.toggle('active', b.dataset.group === gid));
    $$('.settings-group', root).forEach((p) => { p.hidden = p.dataset.groupPanel !== gid; });
    try { history.replaceState(null, '', `#${gid}`); } catch { /* ignore */ }
  });

  function refreshHero() {
    const hero = root.querySelector('.settings-hero');
    if (hero && state) hero.outerHTML = engineHtml(state, values.fusion_engine);
  }

  resetBtn.onclick = () => {
    if (!state) return;
    invalidKeys.clear();
    for (const f of fields) values[f.key] = f.default;
    values.fusion_engine = engineDefault;
    for (const f of fields) setDomValue(f);
    refreshHero();
    updateDirtyState();
    toast('已填入默认值，尚未保存；请点击“保存并应用”');
  };

  saveBtn.onclick = async () => {
    if (!state || saveBtn.disabled) return;
    if (invalidKeys.size) {
      toast('有参数格式不正确，请先修正标红的输入项', true);
      return;
    }
    const payload = {};
    for (const f of fields) payload[f.key] = values[f.key];
    payload.fusion_engine = values.fusion_engine;
    saveBtn.disabled = true;
    saveBtn.textContent = '保存中…';
    try {
      const data = await api('/settings/advanced', { method: 'PUT', body: { values: payload } });
      render(data);
      toast('高级设置已保存，对新任务/重跑任务生效');
    } catch (err) {
      toast(err.message || '保存失败', true);
      saveBtn.textContent = '保存并应用';
      updateDirtyState();
    }
  };

  async function load() {
    root.innerHTML = '<div class="card"><div class="empty">加载中…</div></div>';
    try {
      const data = await api('/settings/advanced');
      render(data);
    } catch (err) {
      root.innerHTML = `<div class="card"><div class="empty">加载失败：${esc(err.message || err)}</div></div>`;
      saveBtn.disabled = true;
      resetBtn.disabled = true;
    }
  }

  await load();
})();
