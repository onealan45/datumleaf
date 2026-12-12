// The command search invokes the same visible controls as the ribbon. It does
// not duplicate command implementations or bypass their eligibility checks.
export function createStudioCommandSearch({ root, dialog, input, results, count, showWorkspace, canOpen, notify }) {
  const resultLimit = 60;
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
    return [...root.querySelectorAll('[data-workspace-panel] button, .ws-file-actions button, .ws-edit-actions button, #bw-project-name')]
      .filter(button => !contextHidden(button))
      .flatMap(button => {
        const action = actionAttributes.find(attribute => button.hasAttribute(attribute));
        const family = action === 'data-command-target' ? 'control' : ['data-feat', 'data-command-feat'].includes(action)
          ? 'feature' : ['data-view', 'data-command-view'].includes(action) ? 'view' : action;
        const key = action ? family + ':' + button.getAttribute(action) : button.id ? 'control:' + button.id : '';
        if (!key || seen.has(key)) return [];
        seen.add(key);
        const label = button.id === 'bw-project-name' ? 'Rename project' : button.querySelector('.wsr-label')?.textContent.trim()
          || button.getAttribute('aria-label') || button.textContent.trim() || button.title;
        if (!label) return [];
        const workspace = button.closest('[data-workspace-panel]')?.dataset.workspacePanel;
        const group = workspace ? root.querySelector('[data-workspace="' + workspace + '"]')?.textContent.trim() : 'Project';
        const described = button.getAttribute('aria-describedby')?.split(/\s+/).map(id => document.getElementById(id)?.textContent || '').join(' ');
        const reason = button.disabled || button.getAttribute('aria-disabled') === 'true'
          ? described || button.title || 'Unavailable for the current selection' : '';
        return [{ key, button, label, workspace, group, reason,
          search: (label + ' ' + (button.title || '') + ' ' + key + ' ' + (group || '')).toLocaleLowerCase() }];
      });
  }
  function invoke(entry) {
    if (entry.reason) return;
    dialog.close();
    if (entry.workspace) showWorkspace(entry.workspace);
    entry.button.click();
  }
  function render() {
    const terms = input.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const matches = entries.filter(entry => terms.every(term => entry.search.includes(term)));
    results.replaceChildren();
    const limited = matches.length > resultLimit;
    count.textContent = document.documentElement.lang.startsWith('zh')
      ? matches.length + ' 個指令' + (limited ? '，僅顯示前 ' + resultLimit + ' 個。請輸入關鍵字縮小範圍。' : '')
      : matches.length + (matches.length === 1 ? ' command' : ' commands') + (limited ? ' · First ' + resultLimit + ' shown. Type to narrow the list.' : '');
    for (const entry of matches.slice(0, resultLimit)) {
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
    const next = event.key === 'ArrowDown' ? index + 1 : Math.max(0, index) - 1;
    buttons.at(next % buttons.length).focus();
  });
  return { open, close: () => dialog.close(), setQuery(value) { input.value = String(value); render(); } };
}
