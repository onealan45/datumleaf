export function createStudioCommandSearch({ root, dialog, input, results, count, showWorkspace, canOpen, notify }) {
  const normalize = text => text.normalize('NFKC').trim().toLowerCase();
  const chinese = () => document.documentElement.lang.startsWith('zh');
  let entries = [];
  const actionAttributes = ['data-command-target', 'data-command-feat', 'data-feat', 'data-v5-command',
    'data-assembly-command', 'data-assembly-mate', 'data-inspection-command', 'data-display-mode', 'data-view', 'data-command-view'];
  const contextHidden = element => {
    for (let node = element; node && node !== root; node = node.parentElement) {
      if (node.hidden && !node.hasAttribute('data-workspace-panel')) return true;
    }
    return false;
  };
  function collect() {
    const seen = new Set();
    return [...root.querySelectorAll('[data-workspace-panel] button, #dl-views [data-view], #bw-display-style option, .ws-file-actions button, .ws-edit-actions button, #bw-project-name')]
      .filter(button => !contextHidden(button))
      .flatMap(button => {
        const action = actionAttributes.find(attribute => button.hasAttribute(attribute));
        const family = action === 'data-command-target' ? 'control' : ['data-feat', 'data-command-feat'].includes(action)
          ? 'feature' : ['data-view', 'data-command-view'].includes(action) ? 'view' : action;
        const key = action ? family + ':' + button.getAttribute(action) : button.id ? 'control:' + button.id : '';
        if (!key || seen.has(key)) return [];
        seen.add(key);
        const label = button.id === 'bw-project-name' ? (chinese() ? '重新命名專案' : 'Rename project') : button.querySelector('.wsr-label')?.textContent.trim()
          || button.getAttribute('aria-label') || button.textContent.trim() || button.title;
        if (!label) return [];
        const workspace = button.closest('[data-workspace-panel]')?.dataset.workspacePanel;
        const group = workspace ? root.querySelector('[data-workspace="' + workspace + '"]')?.textContent.trim() : chinese() ? '專案' : 'Project';
        const described = button.getAttribute('aria-describedby')?.split(/\s+/).map(id => document.getElementById(id)?.textContent || '').join(' ');
        const reason = button.disabled || button.getAttribute('aria-disabled') === 'true'
          ? described || button.title || 'Unavailable for the current selection' : '';
        const aliases = button.id === 'bw-project-name' ? ['Rename project', '重新命名專案'] : globalThis.__datumleafCommandNames?.(label) || [];
        const names = [label, ...aliases].map(normalize);
        return [{ key, button, label, workspace, group, reason, names,
          search: normalize([...names, button.title, key, group].join(' ')) }];
      });
  }
  function invoke(entry) {
    if (entry.reason) return;
    dialog.close();
    if (entry.workspace) showWorkspace(entry.workspace);
    if (entry.button.tagName === 'OPTION') {
      entry.button.selected = true;
      entry.button.parentElement.dispatchEvent(new Event('change', {bubbles:true}));
    } else entry.button.click();
  }
  function render() {
    const query = normalize(input.value);
    const terms = query.split(/\s+/);
    const matches = entries.filter(entry => terms.every(term => entry.search.includes(term)));
    if (query) {
      const rank = entry => entry.names.includes(query) ? 0 : entry.names.some(name => name.startsWith(query)) ? 1 : 2;
      matches.sort((a, b) => rank(a) - rank(b));
    }
    results.replaceChildren();
    results.scrollTop = 0;
    count.textContent = chinese()
      ? matches.length + ' 個指令' + (matches.length ? ' · ↑ ↓ 選擇，Enter 執行' : ' · 試試其他關鍵字')
      : matches.length + (matches.length === 1 ? ' command' : ' commands') + (matches.length ? ' · ↑ ↓ Select, Enter Run' : ' · Try another keyword');
    for (const entry of matches) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button'; button.dataset.commandSearchKey = entry.key;
      button.disabled = Boolean(entry.reason);
      const label = document.createElement('span'); label.textContent = entry.label;
      const detail = document.createElement('small'); detail.textContent = entry.reason || entry.group || '';
      button.append(label, detail); button.addEventListener('click', () => invoke(entry));
      item.append(button); results.append(item);
    }
  }
  function open() {
    const reason = canOpen();
    if (reason) { notify(reason); return false; }
    entries = collect(); input.value = ''; render();
    if (!dialog.open) dialog.showModal();
    input.focus(); return true;
  }
  input.addEventListener('input', render);
  dialog.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); dialog.close(); return; }
    if (event.key === 'Enter' && document.activeElement === input) {
      event.preventDefault();
      results.querySelector('button:not(:disabled)')?.click();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const buttons = [...results.querySelectorAll('button:not(:disabled)')];
    if (!buttons.length) return;
    const index = buttons.indexOf(document.activeElement);
    if (index === 0 && event.key === 'ArrowUp') return input.focus();
    const next = event.key === 'ArrowDown' ? index + 1 : index === -1 ? -1 : index - 1;
    buttons.at(next % buttons.length).focus();
  });
  return { open, close: () => dialog.close(), setQuery(value) { input.value = String(value); render(); } };
}
