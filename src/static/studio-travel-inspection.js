import { studioTravelDrivers } from './studio-assembly-drag.js';

export function openTravelInspection({ showPanel = panel => panel.show(), assembly, bodies, selectedOccurrenceId, selectedBodies, inspect, applyPose }) {
  const text = (zh, en) => document.documentElement.lang === 'en' ? en : zh;
  const dialog = document.createElement('dialog');
  dialog.id = 'bw-travel-dialog';
  dialog.className = 'ws-v5-command';
  dialog.setAttribute('aria-labelledby', 'bw-travel-title');
  dialog.innerHTML = `
    <form>
      <header><span>${text('組合件 · 精確實體', 'Assembly · Exact solids')}</span>
        <h2 id="bw-travel-title">${text('行程干涉與間隙', 'Interference and clearance along travel')}</h2></header>
      <div class="ws-v5-command-fields">
        <label>${text('檢查方式', 'Method')}<select name="method">
          <option value="samples">${text('快速抽樣', 'Quick samples')}</option>
          <option value="continuous">${text('連續碰撞', 'Continuous collision')}</option>
        </select></label>
        <label>${text('驅動配合', 'Driving mate')}<select name="mateId"></select></label>
        <label>${text('實體 A', 'Solid A')}<select name="left"></select></label>
        <label>${text('實體 B', 'Solid B')}<select name="right"></select></label>
        <label>${text('起始偏移', 'Start offset')}<input type="number" name="start" required step="any" value="0"></label>
        <label>${text('結束偏移', 'End offset')}<input type="number" name="end" required step="any"></label>
        <label class="is-wide">${text('取樣點數（含兩端）', 'Samples including both endpoints')}<input type="number" name="count" required min="2" max="101" value="11"></label>
        <label class="is-wide">${text('同步驅動', 'Synchronized drive')}<select name="second"></select></label>
        <label>${text('第二軸起點', 'Second start')}<input type="number" step="any" name="secondStart" required value="0"></label>
        <label>${text('第二軸終點', 'Second end')}<input type="number" step="any" name="secondEnd" required value="10"></label>
        <p class="is-wide" data-travel-help></p>
      </div>
      <div role="status" id="bw-travel-results"></div>
      <p role="alert" class="ws-v5-command-error"></p>
      <footer><button type="button">${text('關閉', 'Close')}</button>
        <button type="submit" class="ws-primary">${text('檢查行程', 'Check travel')}</button></footer>
    </form>`;
  const form = dialog.querySelector('form');
  const { mateId, left, right, start, end, count, second, secondStart, secondEnd } = form.elements;
  const method = form.elements.namedItem('method');
  const results = form.querySelector('[role="status"]');
  const error = form.querySelector('[role="alert"]');
  const run = form.querySelector('[type="submit"]');
  form.querySelector('[type="button"]').onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  const drivers = assembly ? studioTravelDrivers(assembly) : [];
  const solids = bodies.filter(body => body.geometry?.brepValid && body.geometry.solidCount > 0 && !body.lastValid && !body.error && !body.suppressed);
  if (!drivers.length || solids.length < 2) {
    form.querySelector('.ws-v5-command-fields').remove();
    run.remove();
    error.textContent = text('請先建立含兩個有效實體的組合件，並設定滑動或旋轉配合。',
      'Use an assembly with two valid solids and a slider or revolute mate.');
    showPanel(dialog);
    return;
  }
  const names = new Map(assembly.occurrences.map(entry => [entry.id, entry.name]));
  for (const driver of drivers) {
    mateId.add(new Option(driver.name + ' · ' + names.get(driver.occurrenceId) + ' (' + driver.unit + ')'
      + (driver.relative ? text(' · 相對', ' · Relative') : ''), driver.mateId));
  }
  const selected = drivers.find(driver => driver.occurrenceId === selectedOccurrenceId);
  if (selected) mateId.value = selected.mateId;
  const options = document.createDocumentFragment();
  const counts = new Map();
  for (const body of solids) counts.set(body.bodyName, (counts.get(body.bodyName) || 0) + 1);
  for (const body of solids) {
    const option = new Option(counts.get(body.bodyName) > 1 ? body.bodyName + ' · ' + body.bodyId : body.bodyName, body.bodyId);
    option.title = body.bodyId;
    options.append(option);
  }
  left.append(options.cloneNode(true));
  right.append(options);
  const updateFields = () => {
    const continuous = method.value === 'continuous';
    for (const field of [count, second, secondStart, secondEnd]) {
      const show = field === count ? !continuous : continuous && second.options.length > 1 && (field === second || !!second.value);
      field.parentElement.style.display = show ? '' : 'none';
      field.disabled = !show;
    }
    form.querySelector('[data-travel-help]').textContent = continuous
      ? text('僅檢查所選兩件。以目前姿態為零點，固定軸等速同步。閉鏈或精度不足時列為無法判定。',
        'Only this pair. Fixed axes move uniformly from offsets relative to the current pose. Closed loops or insufficient precision are inconclusive.')
      : text('偏移相對於目前姿態。僅檢查取樣點，無法排除點與點之間的碰撞。',
        'Offsets are relative to the current pose. Collisions between samples may go undetected.');
  };
  const initialize = () => {
    const driver = drivers[mateId.selectedIndex];
    second.replaceChildren(new Option(text('無', 'None'), ''));
    for (const item of drivers) if (!item.relative && item.occurrenceId !== driver.occurrenceId) {
      second.add(new Option(item.name + ' · ' + names.get(item.occurrenceId) + ' (' + item.unit + ')', item.mateId));
    }
    updateFields();
    start.value = '0';
    end.value = driver.unit === 'mm' ? '10' : '45';
    const picked = selectedBodies.length === 2 ? selectedBodies.map(body => body.bodyId) : [];
    const moving = solids.find(body => body.occurrenceInstance?.occurrencePath?.[0] === driver.occurrenceId);
    left.value = picked[0] || moving?.bodyId || solids[0].bodyId;
    right.value = picked[1] || solids.find(body => body.bodyId !== left.value).bodyId;
  };
  initialize();
  mateId.onchange = initialize;
  method.onchange = second.onchange = updateFields;
  form.oninput = () => { results.replaceChildren(); error.textContent = ''; };
  form.onsubmit = async event => {
    event.preventDefault();
    if (run.disabled) return;
    if (left.value === right.value || !left.value || !right.value) {
      error.textContent = text('請選擇兩個不同的實體。', 'Select two different solids.');
      return;
    }
    if (start.valueAsNumber === end.valueAsNumber) {
      error.textContent = text('起始與結束偏移必須不同。', 'Enter different start and end offsets.');
      return;
    }
    const continuous = method.value === 'continuous';
    const controls = [run, method, mateId, left, right, start, end, count, second, secondStart, secondEnd];
    for (const control of controls) control.disabled = true;
    error.textContent = '';
    results.textContent = continuous ? text('正在檢查掃掠區間…', 'Checking swept intervals…')
      : text('正在逐點求解與檢查…', 'Solving and checking sampled poses…');
    try {
      const inspection = await inspect({
        mateId: mateId.value, start: start.valueAsNumber, end: end.valueAsNumber, count: continuous ? 2 : count.valueAsNumber, continuous,
        ...(continuous && second.value ? { secondary: { mateId: second.value, start: secondStart.valueAsNumber, end: secondEnd.valueAsNumber } } : {}),
      }, [left.value, right.value]);
      if (!dialog.open) return;
      const { driver, samples } = inspection;
      const number = value => Number(value.toPrecision(continuous ? 12 : 8));
      const labels = { interference: text('干涉', 'Interference'), clearance: text('間隙', 'Clearance'), contact: text('接觸', 'Contact') };
      const summary = document.createElement('strong');
      summary.textContent = Object.entries(labels).map(([state, label]) => label + ' ' + samples.filter(row => row.state === state).length).join(' · ');
      if (continuous) {
        const states = { interference: text('確認穿入', 'Penetration confirmed'), contact: text('確認接觸', 'Contact confirmed'),
          clearance: text('全程有間隙', 'Clear throughout'), unknown: text('無法判定', 'Inconclusive') };
        summary.dataset.travelState = inspection.state;
        summary.textContent = states[inspection.state] + ' · ' + samples.length + text(' 次精確檢查', ' exact checks');
        if (inspection.interval) {
          const caption = inspection.state === 'unknown' ? text('未判定區間', 'Unresolved interval') : text('首次碰撞區間', 'First collision interval');
          summary.append(document.createElement('br'), caption + ' [' + [...inspection.interval].sort((a, b) => a - b).map(number).join(', ') + '] ' + driver.unit);
        }
        if (inspection.reason) summary.append(document.createElement('br'), inspection.reason);
        if (inspection.witness && applyPose) {
          const jump = document.createElement('button');
          jump.type = 'button';
          jump.className = 'ws-primary';
          jump.textContent = text('移至首次碰撞區間（可復原）', 'Move to first collision interval (undoable)');
          jump.onclick = () => {
            try {
              applyPose(inspection.witness.placements);
              dialog.close();
            } catch (cause) { error.textContent = String(cause.message || cause); }
          };
          summary.append(document.createElement('br'), jump);
        }
      }
      const table = document.createElement('table');
      const header = table.createTHead().insertRow();
      const columns = [text('偏移', 'Offset') + ' (' + driver.unit + ')', text('狀態', 'State'), text('干涉 (mm³)', 'Overlap (mm³)'), text('間隙 (mm)', 'Gap (mm)')];
      if (!continuous) columns.push(text('自由度', 'DOF'), text('秩', 'Rank'));
      for (const title of columns) {
        const th = document.createElement('th');
        th.textContent = title;
        header.append(th);
      }
      const body = table.createTBody();
      if (continuous && second.value) {
        const th = document.createElement('th');
        th.textContent = text('第二軸', 'Axis 2') + ' (' + drivers.find(item => item.mateId === second.value).unit + ')';
        header.append(th);
      }
      for (const sample of samples) {
        const row = body.insertRow();
        row.dataset.state = sample.state;
        const limits = (sample.activeLimits || []).map(limit => limit.bound === 'minimum' ? text('下限', 'Min') : text('上限', 'Max'));
        const values = [number(sample.offset), [labels[sample.state], ...limits].join(' · '), number(sample.interferenceVolumeMm3), number(sample.minimumClearanceMm)];
        if (!continuous) values.push(sample.degreesOfFreedom, sample.rank);
        for (const value of values) row.insertCell().textContent = value;
        if (sample.secondaryOffset != null) row.insertCell().textContent = number(sample.secondaryOffset);
      }
      results.replaceChildren(summary, table);
    } catch (cause) {
      results.replaceChildren();
      error.textContent = (continuous
        ? text('無法判定整段行程', 'Inconclusive for travel') + ' [' + start.value + ', ' + end.value + '] · '
        : text('無法完成行程檢查。', 'Travel check failed. ')) + String(cause.message || cause);
    } finally {
      for (const control of controls) control.disabled = false;
      updateFields();
    }
  };
  showPanel(dialog);
}
