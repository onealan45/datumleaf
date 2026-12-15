export function createDocumentTabs({ read, restore, create, operate }) {
  const strip = document.getElementById('dl-documents');
  const list = strip.querySelector('[role="tablist"]');
  const add = document.getElementById('dl-new-document');
  const ask = document.getElementById('dl-close-document');
  const documents = [{}];
  let active = documents[0], closing = null, serial = 1;
  function draw() {
    const current = read(false);
    const focused = document.activeElement;
    const index = [...list.children].findIndex(node => node.contains(focused));
    list.replaceChildren();
    for (const item of documents) {
      const selected = item === active;
      const info = selected ? current : item.state;
      const group = document.createElement('div');
      group.className = 'dl-document';
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.setAttribute('role','tab');
      tab.setAttribute('aria-selected', String(selected));
      tab.textContent = (info.dirty ? '● ' : '') + info.name;
      tab.title = info.name + (info.dirty ? ' · 尚未儲存' : '');
      tab.onclick = () => { if (!selected) operate(() => activate(item)); };
      const close = document.createElement('button');
      close.type = 'button';
      close.title = '關閉 ' + info.name;
      close.setAttribute('aria-label',close.title);
      close.textContent = '×';
      close.onclick = () => operate(() => {
        const latest = item === active ? read(false) : item.state;
        if (!latest.dirty) return remove(item);
        closing = item;
        ask.querySelector('p').textContent = '「' + latest.name + '」有未儲存的變更。仍要關閉並捨棄變更嗎？';
        ask.showModal();
        ask.querySelector('[value="cancel"]').focus();
      });
      group.append(tab, close);
      list.append(group);
    }
    if (index >= 0) list.children[index]?.firstChild.focus({preventScroll:true});
    list.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function park(force = false) {
    const snapshot = read(true);
    if (!force && snapshot.empty && documents.length === 1) return;
    active.state = snapshot;
    active = {};
    documents.push(active);
  }
  function activate(item) {
    if (!documents.includes(item) || item === active) return;
    const previous = active;
    previous.state = read(true);
    active = item;
    const saved = item.state;
    try {
      restore(saved);
      delete item.state;
    } catch (error) {
      active = previous;
      throw error;
    }
    draw();
  }
  function remove(item) {
    const i = documents.indexOf(item);
    if (i < 0) return;
    if (item === active) {
      if (documents.length === 1) create(++serial);
      else activate(documents[i-1] || documents[i+1]);
    }
    if (item !== active) documents.splice(i,1);
    draw();
  }
  ask.addEventListener('close', () => {
    if (closing && ask.returnValue === 'discard') remove(closing);
    ask.returnValue = '';
    closing = null;
  });
  add.onclick = () => operate(() => {
    park(true);
    create(++serial);
    draw();
  });
  list.onwheel = event => {
    if (!event.deltaY || list.scrollWidth <= list.clientWidth) return;
    event.preventDefault();
    list.scrollLeft += event.deltaY;
  };
  window.addEventListener('beforeunload',event => {
    if (!documents.some(item => item !== active && item.state?.dirty)) return;
    event.preventDefault();
    event.returnValue = '';
  });
  function openParts() {
    return documents.filter(item => item !== active && item.state?.doc.rootDocument.kind === 'part' && !item.state.doc.metadata?.editContext)
      .map(item => item.state.doc);
  }
  function hasProject(id) {
    return documents.some(item => (item === active ? read(true) : item.state)?.doc.projectId === id);
  }
  return {draw, park, openParts, hasProject};
}
