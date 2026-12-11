// The command search invokes the same visible controls as the ribbon. It does
// not duplicate command implementations or bypass their eligibility checks.
export function createStudioCommandSearch({ root, dialog, input, results, count, showWorkspace, canOpen, notify }) {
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
    count.textContent = matches.length + ' commands' + (matches.length > 60 ? ' · first 60 shown; type to narrow' : '');
    for (const entry of matches.slice(0, 60)) {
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
    const buttons = [...results.querySelectorAll('button:not(:disabled)')];
    const index = buttons.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (buttons.length) buttons[index < 0 ? event.key === 'ArrowDown' ? 0 : buttons.length - 1
        : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus();
    } else if (event.key === 'Enter' && document.activeElement === input) {
      event.preventDefault(); buttons[0]?.click();
    }
  });
  return { open, close: () => dialog.close(), setQuery(value) { input.value = String(value); render(); } };
}
