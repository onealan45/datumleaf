import { studioTravelDrivers } from './studio-assembly-drag.js';

export function openTravelInspection({ assembly, bodies, selectedOccurrenceId, selectedBodies, inspect }) {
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
        <label class="is-wide">${text('驅動配合', 'Driving mate')}<select name="mateId"></select></label>
        <label>${text('實體 A', 'Solid A')}<select name="left"></select></label>
        <label>${text('實體 B', 'Solid B')}<select name="right"></select></label>
        <label>${text('起始偏移', 'Start offset')}<input type="number" name="start" required step="any" value="0"></label>
        <label>${text('結束偏移', 'End offset')}<input type="number" name="end" required step="any"></label>
        <label class="is-wide">${text('取樣點數（含兩端）', 'Samples including both endpoints')}<input type="number" name="count" required min="2" max="101" value="11"></label>
        <p class="is-wide">${text('以目前姿態為零點，沿固定件的配合軸取樣。僅檢查這兩個實體的取樣姿態，無法排除取樣點之間的碰撞。',
          'Offsets start at the current pose along the fixed mate axis. Checks only this pair at sampled poses. Collisions between samples may go undetected.')}</p>
      </div>
      <div role="status" id="bw-travel-results"></div>
      <p role="alert" class="ws-v5-command-error"></p>
      <footer><button type="button">${text('關閉', 'Close')}</button>
        <button type="submit" class="ws-primary">${text('檢查行程', 'Check travel')}</button></footer>
    </form>`;
  const form = dialog.querySelector('form');
  const { mateId, left, right, start, end, count } = form.elements;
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
    error.textContent = text('請先建立含兩個有效實體的組合件，並設定一端固定的滑動或旋轉配合。',
      'Use an assembly with two valid solids and a slider or revolute mate anchored to a fixed component.');
    dialog.showModal();
    return;
  }
  const names = new Map(assembly.occurrences.map(entry => [entry.id, entry.name]));
  for (const driver of drivers) {
    mateId.add(new Option(driver.name + ' · ' + names.get(driver.occurrenceId) + ' (' + driver.unit + ')', driver.mateId));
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
  const initialize = () => {
    const driver = drivers[mateId.selectedIndex];
    start.value = '0';
    end.value = driver.unit === 'mm' ? '10' : '45';
    const picked = selectedBodies.length === 2 ? selectedBodies.map(body => body.bodyId) : [];
    const moving = solids.find(body => body.occurrenceInstance?.occurrencePath?.[0] === driver.occurrenceId);
    left.value = picked[0] || moving?.bodyId || solids[0].bodyId;
    right.value = picked[1] || solids.find(body => body.bodyId !== left.value).bodyId;
  };
  initialize();
  mateId.onchange = initialize;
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
    const controls = [run, mateId, left, right, start, end, count];
    for (const control of controls) control.disabled = true;
    error.textContent = '';
    results.textContent = text('正在逐點求解與檢查…', 'Solving and checking sampled poses…');
    try {
      const inspection = await inspect({
        mateId: mateId.value, start: start.valueAsNumber, end: end.valueAsNumber, count: count.valueAsNumber,
      }, [left.value, right.value]);
      if (!dialog.open) return;
      const { driver, samples } = inspection;
      const number = value => Number(value.toPrecision(8));
      const labels = { interference: text('干涉', 'Interference'), clearance: text('間隙', 'Clearance'), contact: text('接觸', 'Contact') };
      const summary = document.createElement('strong');
      summary.textContent = Object.entries(labels).map(([state, label]) => label + ' ' + samples.filter(row => row.state === state).length).join(' · ');
      const table = document.createElement('table');
      const header = table.createTHead().insertRow();
      for (const title of [text('偏移', 'Offset') + ' (' + driver.unit + ')', text('狀態', 'State'), text('干涉 (mm³)', 'Overlap (mm³)'), text('間隙 (mm)', 'Gap (mm)'), text('自由度', 'DOF'), text('秩', 'Rank')]) {
        const th = document.createElement('th');
        th.textContent = title;
        header.append(th);
      }
      const body = table.createTBody();
      for (const sample of samples) {
        const row = body.insertRow();
        row.dataset.state = sample.state;
        const limits = sample.activeLimits.map(limit => limit.bound === 'minimum' ? text('下限', 'Min') : text('上限', 'Max'));
        for (const value of [number(sample.offset), [labels[sample.state], ...limits].join(' · '), number(sample.interferenceVolumeMm3),
          number(sample.minimumClearanceMm), sample.degreesOfFreedom, sample.rank]) row.insertCell().textContent = value;
      }
      results.replaceChildren(summary, table);
    } catch (cause) {
      results.replaceChildren();
      error.textContent = text('無法完成行程檢查。', 'Travel check failed. ') + String(cause.message || cause);
    } finally {
      for (const control of controls) control.disabled = false;
    }
  };
  dialog.showModal();
}
