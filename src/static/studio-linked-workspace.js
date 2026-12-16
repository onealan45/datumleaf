import { attachParts, createAssembly, partFileId, placementMatrix, readAssembly, readPart, replaceLinkedPart, resolveAssembly, splitAssembly, writePart } from './studio-linked-documents.js';
import { MAX_ZIP_BYTES, listFolder, packFiles, readFiles, readFolder, safeName, safePath, unpackFiles, writeFolder, interruptedSave, resumeSave } from './studio-linked-storage.js';
import { assembleModule, parentAssembly, readEnvelope, splitTree, openTree, writeDrawing, restoreModel } from './studio-linked-project.js';
import { studioSha256BytesHex } from './studio-sha256.js';
import { createStudioV5ComponentOccurrence } from './studio-v5-runtime-document.js';
import { solveStudioV5Assembly } from './studio-v5-assembly.js';

const tr = (zh, en) => document.documentElement.lang === 'en' ? en : zh;
const isPart = name => /\.dpart$/i.test(name);
const isAssembly = name => /\.dasm$/i.test(name);
const isDrawing = name => /\.ddrw$/i.test(name);
const keyed = entries => new Map(entries.map(entry => [entry.fileId, entry]));

function download(name, bytes) {
  const link = document.createElement('a');
  link.download = name;
  link.href = URL.createObjectURL(new Blob([bytes], { type: /\.zip$/i.test(name) ? 'application/zip' : 'application/json' }));
  try {
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }
}

function instanceCounts(doc) {
  const counts = new Map();
  const solution = solveStudioV5Assembly(doc, doc.rootDocument.assemblyId, { enumerateOnly: true });
  for (const { definition } of solution.leafOccurrences) {
    counts.set(definition.partId, (counts.get(definition.partId) ?? 0) + 1);
  }
  return counts;
}

function addSources(input, incoming) {
  const parts = new Map(input);
  const ids = new Set();
  for (const [fileName, bytes] of incoming) {
    if (!isPart(fileName)) throw new Error(tr('請選擇 .dpart 零件檔。', 'Choose .dpart files.'));
    const fileId = partFileId(bytes);
    if (ids.has(fileId)) throw new Error(tr('選到了同一零件的多個版本，請只選一份。', 'Select only one version of each part.'));
    ids.add(fileId);
    parts.set(fileId, { fileId, fileName, bytes });
  }
  return parts;
}

function applySourceNames(manifest, sources) {
  const names = new Set();
  let changed = false;
  for (const link of manifest.links) {
    const fileName = safePath(sources.get(link.fileId)?.fileName ?? link.fileName);
    const key = fileName.normalize('NFC').toLowerCase();
    if (names.has(key)) throw new Error(tr('有兩個零件使用相同的檔名，請先重新命名。', 'Two parts use the same filename.'));
    names.add(key);
    if (fileName !== link.fileName) {
      changed = true;
      link.fileName = fileName;
    }
  }
  return changed;
}

async function matchDirectory(directory, sources) {
  if (!directory) return null;
  const selected = [...sources.values()].filter(entry => entry.fileName);
  const local = await readFolder(directory, selected.map(entry => entry.fileName));
  return selected.every(({ fileName, bytes }) => local.has(fileName)
    && studioSha256BytesHex(local.get(fileName)) === studioSha256BytesHex(bytes)) ? directory : null;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function searchableList(input, target, entries, row, onChange) {
  const pageSize = 40;
  const bar = element('div', null, 'dl-pager');
  const back = element('button', tr('上一頁', 'Previous'));
  const next = element('button', tr('下一頁', 'Next'));
  const range = element('span');
  range.setAttribute('aria-live', 'polite');
  bar.append(back, range, next);
  target.after(bar);
  let matches = entries;
  let offset = 0;
  function render(start) {
    offset = start;
    const page = matches.slice(start, start + pageSize);
    target.replaceChildren(...page.map(row));
    if (!page.length) target.append(element('p', tr('沒有符合的項目，請換個關鍵字。','No results. Try another keyword.')));
    target.scrollTop = 0;
    bar.hidden = matches.length <= pageSize;
    back.disabled = !start;
    next.disabled = start + pageSize >= matches.length;
    range.textContent = (start + 1) + '–' + (start + page.length) + ' / ' + matches.length;
    onChange?.(matches.length);
  }
  input.oninput = () => {
    const terms = input.value.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
    matches = terms.length ? entries.filter(entry => terms.every(t => entry.search.includes(t))) : entries;
    render(0);
  };
  back.onclick = () => render(offset - pageSize);
  next.onclick = () => render(offset + pageSize);
  render(0);
}

export function mountLinkedWorkspace(host) {
  const save = document.getElementById('bw-save-file');
  const open = document.getElementById('bw-open-file');
  open.accept += ',.dpart,.dasm,.ddrw,.zip';
  open.multiple = true;
  const launcher = element('button', null, 'ws-quick-btn ws-quick-labeled');
  launcher.type = 'button';
  launcher.id = 'dl-files';
  launcher.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M2.5 6V4.5h7l2 2h10V20h-19z"/><path d="M3 10h18M9 15h6"/></svg><span class="dl-file-label"></span>';
  save.before(launcher);
  const dialog = element('dialog');
  dialog.id = 'dl-files-dialog';
  dialog.setAttribute('aria-labelledby', 'dl-files-title');
  document.body.append(dialog);
  const picker = element('input');
  picker.type = 'file';
  picker.hidden = true;
  picker.id = 'dl-file-input';
  const $ = id => dialog.querySelector('#' + id);
  let active = null;
  let pending = null;
  let busy = false;
  let folderView = null;
  let draft = null;
  let calculation = null;
  let paths = new Map();
  let modules = new Map();
  let sourceWarning = '';
  let linkedRequest = 0;

  function split(state) {
    const result = splitAssembly(state.doc, draft || active?.manifest);
    draft = result.manifest;
    return result;
  }

  function updateLauncher() {
    launcher.querySelector('.dl-file-label').textContent = sourceWarning ? tr('來源已變更','Review files') : active?.drawing ? tr('圖紙檔','Drawing') : active?.kind === 'part' ? tr('零件檔', 'Part')
      : active?.kind === 'assembly' ? tr('組合檔', 'Assembly') : tr('分檔', 'Files');
    launcher.title = sourceWarning || tr('零件、組合件與工程圖 · 分檔儲存、插入及更新', 'Part, assembly and drawing files · Save, insert and refresh') + ' (.dpart / .dasm / .ddrw / ZIP)';
    launcher.classList.toggle('dl-changed', Boolean(sourceWarning));
    launcher.setAttribute('aria-label', launcher.title);
    save.title = active ? active.directory
      ? tr('儲存分檔變更到已連結的資料夾', 'Save changes to the linked folder')
      : tr('下載目前零件或組合件檔案包', 'Download current part or assembly package')
      : tr('儲存完整 .mcad 專案', 'Save a complete .mcad project');
  }

  function setActive(next) {
    draft = null;
    linkedRequest++;
    sourceWarning = '';
    paths = new Map();
    modules = next?.modules || new Map();
    if (next) {
      next.accepted = host.current().hash;
      next.original ??= host.current().doc;
    }
    active = next;
    updateLauncher();
  }

  function summary(message, danger = false) {
    const node = $('dl-status');
    node.textContent = message;
    node.dataset.tone = danger ? 'error' : 'normal';
    node.hidden = !message;
    if (danger) node.scrollIntoView({ block: 'nearest' });
  }

  function setBusy(value) {
    busy = value;
    dialog.setAttribute('aria-busy', String(value));
    dialog.querySelectorAll('button, select, input:not([type=file])').forEach(node => {
      if (value && !node.disabled) {
        node.disabled = true;
        node.dataset.locked = 'true';
      } else if (!value && node.dataset.locked) {
        node.disabled = false;
        delete node.dataset.locked;
      }
    });
  }

  async function rebuild(action) {
    calculation = new AbortController();
    $('dl-close').disabled = false;
    $('dl-close').title = tr('取消計算', 'Cancel calculation');
    $('dl-close').textContent = tr('取消計算', 'Cancel');
    $('dl-close').setAttribute('aria-label', $('dl-close').title);
    try {
      await action(calculation.signal);
    } finally {
      calculation = null;
      $('dl-close').title = 'Esc';
      $('dl-close').textContent = '×';
      $('dl-close').setAttribute('aria-label', tr('關閉', 'Close'));
    }
  }

  async function run(work, message) {
    if (busy) return;
    const state = host.current();
    if (!state.ready) return host.notify(tr('請先完成目前的操作。', 'Finish the current operation first.'));
    if (!dialog.open) show();
    setBusy(true);
    summary(message || tr('正在核對檔案…', 'Checking files…'));
    const check = () => {
      const live = host.current();
      if (live.revision !== state.revision || live.doc !== state.doc || !live.ready) {
        throw new Error(tr('設計已變更，請重新操作。', 'The design changed. Try again.'));
      }
    };
    try {
      await work(state, check);
    } catch (error) {
      if (error.name === 'AbortError') summary(tr('已取消。', 'Cancelled.'));
      else if (error.code === 'EXTERNAL_REFERENCE_NONPARALLEL') summary(tr('投影孔位的兩個草圖平面必須平行。請核對零件位置和配合。', 'Align the two sketch planes before projecting circular holes.'), true);
      else summary(error.name === 'NotAllowedError' ? tr('未取得讀寫權限，可改用下載。', 'Folder permission was denied. Use Download instead.') : error.message, true);
    } finally {
      setBusy(false);
    }
  }

  function finish(message) {
    pending = null;
    folderView = null;
    dialog.close();
    host.notify(message);
  }

  function choose(accept, multiple, action) {
    picker.value = '';
    picker.accept = accept;
    picker.multiple = multiple;
    picker.onchange = () => {
      const files = [...picker.files];
      if (files.length) action(files);
    };
    picker.click();
  }

  async function selectDirectory(mode) {
    if (!window.showDirectoryPicker) throw new Error(tr('瀏覽器不支援資料夾存取，請使用下載。', 'Use Download in this browser.'));
    return window.showDirectoryPicker({ id: 'datumleaf-projects', mode });
  }

  function sourceName(state, kind) {
    if (active?.kind === kind) return active.fileName;
    const name = state.stem.replace(/[\p{Cc}\p{Cs}\p{Bidi_Control}\u2028\u2029]/gu, '_').replace(/^[. ]+/, '');
    return (name || 'Datumleaf') + (kind === 'part' ? '.dpart' : '.dasm');
  }

  function requireExact(state) {
    if (!state.exact || state.doc.metadata?.editContext || state.shared) {
      throw new Error(tr('請先返回最上層並完成精確重建。', 'Return to the top level and finish the exact rebuild first.'));
    }
  }

  async function folderSources(directory, rootName, initial = new Map()) {
    const entries = new Map(initial);
    let total = [...entries.values()].reduce((sum, data) => sum + data.length, 0);
    let names;
    let queue = [rootName];
    const visited = new Set();
    while (queue.length) {
      const current = [...new Set(queue)].filter(path => !visited.has(path));
      queue = [];
      if (!current.length) break;
      const loaded = await readFolder(directory, current.filter(path => !entries.has(path)));
      for (const [path, data] of loaded) {
        entries.set(path, data);
        total += data.length;
      }
      if (entries.size > 10001 || total > 256 * 1024 * 1024) throw new Error(tr('超出專案檔案數或容量上限。','Project exceeds file or size limit.'));
      for (const path of current) {
        visited.add(path);
        if (isPart(path) || !entries.has(path)) continue;
        const envelope = readEnvelope(path, entries.get(path));
        const children = envelope.kind === 'drawing' ? [envelope.source] : [...envelope.links,...envelope.children];
        for (const child of children) {
          if (entries.has(child.fileName) || visited.has(child.fileName)) continue;
          queue.push(child.fileName);
        }
      }
    }
    try {
      return { ...openTree(entries,rootName), entries };
    } catch (error) {
      if (error.code !== 'MISSING_FILE') throw error;
      names = await listFolder(directory, true);
      const absent = names.filter(path => !entries.has(path));
      const candidates = await readFolder(directory, absent);
      for (const [path,data] of candidates) entries.set(path,data);
      return { ...openTree(entries,rootName), entries };
    }
  }

  async function detectChanges() {
    const binding = active;
    const request = ++linkedRequest;
    if (!binding?.directory || !binding.expected.size) return [];
    const changed = [];
    try {
      const data = await readFolder(binding.directory, binding.expected.keys());
      for (const [name, hash] of binding.expected) {
        if (!data.has(name) || studioSha256BytesHex(data.get(name)) !== hash) changed.push(name);
      }
    } catch (error) {
      if (binding === active && request === linkedRequest) {
        sourceWarning = tr('無法核對來源。請重新開啟專案資料夾。','Cannot check files. Reopen the project folder.');
        updateLauncher();
      }
      throw error;
    }
    if (binding !== active || request !== linkedRequest) throw new DOMException('Cancelled','AbortError');
    sourceWarning = changed.length ? tr('請先核對已變更的來源 · ','Review changed sources · ') + changed.slice(0,3).join('、') : '';
    updateLauncher();
    return changed;
  }

  window.addEventListener('focus', () => {
    if (busy || !active?.directory) return;
    detectChanges().then(changed => {
      if (changed.length) host.notify(sourceWarning, true);
    }).catch(() => { if (sourceWarning) host.notify(sourceWarning, true); });
  });

  function projectFiles(state, rootName, independent = false, model = state.doc) {
    const result = splitAssembly(model, draft || active?.manifest);
    draft = result.manifest;
    const tree = splitTree(result, rootName, modules, paths, independent);
    return tree;
  }

  function pathInput(id, fallback, extension) {
    const field = $(id);
    const value = (field ? field.value.trim() : fallback).replace(/\.(dpart|dasm|ddrw)$/i,'');
    if (!value || /[. ]$/.test(value)) throw new Error(tr('請輸入有效的檔名。','Enter a valid file name.'));
    return safePath(value + extension);
  }

  function saveLinked(mode, drawingMode = false) {
    return run(async (state, check) => {
      requireExact(state);
      const kind = state.doc.rootDocument.kind;
      const connected = active?.kind === kind ? active : null;
      const drawing = (drawingMode || connected?.drawing) && mode !== 'copy';
      const fileName = pathInput('dl-name', sourceName(state, kind), kind === 'part' ? '.dpart' : '.dasm');
      const rootName = drawing ? pathInput('dl-drawing-name', connected?.rootName || fileName, '.ddrw') : fileName;
      const structured = kind === 'assembly' && (state.doc.assemblyDefinitions.length > 1 || modules.size || paths.size || mode === 'copy');
      const model = drawing ? restoreModel(state.doc, connected?.original || {}) : state.doc;
      if (connected?.drawing && connected.drawingModelHash !== host.hash(model)) {
        throw new Error(tr('模型也已修改。請先下載完整 .mcad 備份，再從模型檔更新設計。','The model also changed. Download a .mcad snapshot before editing the source model.'));
      }
      let directory = mode === 'folder' ? connected?.directory : null;
      if (directory?.requestPermission && await directory.requestPermission({ mode: 'readwrite' }) !== 'granted') {
        throw new Error(tr('資料夾未授權寫入，請選擇其他資料夾或使用下載。', 'Write permission denied. Use a different folder or download.'));
      }
      if (mode === 'another-folder' || (mode === 'folder' && !directory)) directory = await selectDirectory('readwrite');
      check();
      let files = new Map();
      const next = { kind, fileName, directory, expected: new Map(), original:model };
      if (kind === 'part') {
        const output = writePart(model, mode === 'copy' ? undefined : connected?.fileId);
        next.fileId = output.fileId;
        files.set(fileName, output.bytes);
      } else if (structured) {
        const tree = projectFiles(state, fileName, mode === 'copy', model);
        files = tree.files;
        next.modules = tree.modules;
        next.manifest = openTree(files, fileName).manifest;
      } else {
        const output = splitAssembly(model, draft || connected?.manifest);
        next.manifest = output.manifest;
        for (const part of output.parts) {
          files.set(part.fileName, part.bytes);
          next.expected.set(part.fileName, part.hash);
        }
        files.set(fileName, output.bytes);
      }
      if (drawing) {
        const existing = connected?.drawing;
        if (existing) {
          files = new Map(connected.sources);
          files.delete(connected.rootName);
        }
        const fileId = kind === 'part' ? next.fileId : next.modules?.get(model.rootDocument.assemblyId)?.fileId || model.projectId;
        const source = { fileId, fileName, hash: studioSha256BytesHex(files.get(fileName)) };
        const versions = new Map([...files].map(([path,content]) => [path,studioSha256BytesHex(content)]));
        const data = writeDrawing(state.doc, source, existing && rootName === connected.rootName ? existing.fileId : undefined, versions);
        files.set(rootName,data);
        next.drawing = readEnvelope(rootName, data);
        next.rootName = rootName;
        next.original = connected?.original && existing ? connected.original : model;
        next.drawingModelHash = host.hash(model);
        next.sources = files;
      }
      if (kind === 'assembly') next.fileId = model.projectId;
      if (structured || drawing) next.sources = files;
      for (const [name, data] of files) next.expected.set(name, studioSha256BytesHex(data));
      if (directory && connected?.directory === directory && (await detectChanges()).length) throw new Error(sourceWarning);
      check();
      let message;
      if (directory) {
        const expected = connected?.directory === directory ? connected.expected : new Map();
        const result = await writeFolder(directory, files, expected);
        message = tr('已寫入 ' + result.written.length + ' 個檔案，略過 ' + result.unchanged.length + ' 個未變更檔案。',
          'Saved ' + result.written.length + ' files. Skipped ' + result.unchanged.length + ' unchanged files.');
      } else {
        if (mode === 'drawing-only') {
          if (!connected?.expected.has(fileName) || [...files].some(([name,data]) => name !== rootName && connected.expected.get(name) !== studioSha256BytesHex(data))) {
            throw new Error(tr('模型與上次儲存的內容不同，請先下載含模型的圖紙包。','Save the model with this drawing before downloading just the drawing.'));
          }
          download(rootName.split('/').pop(), files.get(rootName));
        } else if(kind==='assembly' && files.size===1 && !drawing){
          download(fileName.split('/').pop(),files.get(fileName));
        } else if (kind === 'assembly' || drawing) {
          const zipName = rootName.split('/').pop().replace(/\.(dasm|ddrw)$/i,mode === 'copy' ? '-copy.zip' : '.zip');
          download(zipName, packFiles(files, structured || drawing ? rootName : null));
        } else download(mode === 'copy' ? fileName.replace(/\.dpart$/i, '-copy.dpart') : fileName.split('/').pop(), files.get(fileName));
        message = mode === 'drawing-only' ? tr('已下載獨立工程圖，請與來源模型一起保存。','Keep the drawing with its model.')
          : (kind === 'assembly' && files.size>1) || drawing ? tr('已建立 ZIP。解壓後可逐件編輯，也可直接開啟 ZIP。', 'ZIP ready. Open it directly or extract to edit parts.')
          : tr('已建立文件下載。請確認檔案已存到磁碟。', 'Check the downloaded file on disk.');
      }
      check();
      if (mode !== 'copy' && (directory || !connected?.directory)) {
        setActive(next);
        host.receipt(state.hash, directory ? 'persisted' : 'downloaded');
      }
      finish(message);
    }, tr('正在整理零件與連結…', 'Preparing linked files…'));
  }

  async function acceptOpen(document, binding, check, changedCount, renamed = false) {
    check();
    summary(tr('正在重建並核對精確幾何…', 'Rebuilding and checking exact geometry…'));
    await rebuild(signal => host.open(document, binding.fileName, changedCount > 0 || renamed, signal));
    setActive(binding);
    finish(renamed ? tr('已重新連結零件，請儲存組合件以保留新檔名。', 'Parts linked. Save the assembly to retain the new filenames.')
      : changedCount ? tr('已套用 ' + changedCount + ' 份變更的來源零件。請儲存組合件。', 'Loaded ' + changedCount + ' changed parts. Save the assembly.')
      : tr('已開啟 ', 'Opened ') + binding.fileName);
  }

  async function resolveOpen(request, check) {
    const { manifest, sources, fileName, directory, expected } = request;
    const missing = manifest.links.filter(link => !sources.has(link.fileId));
    if (missing.length) {
      pending = request;
      folderView = null;
      show();
      const message = tr('缺少 ', 'Missing ') + missing.length + tr(' 份零件檔，請重新指定來源。', ' parts. Locate their files.');
      $('dl-missing').textContent = message + ' ' + missing.slice(0, 5).map(link => link.fileName).join('、') + (missing.length > 5 ? '…' : '');
      return;
    }
    const input = new Map(manifest.links.map(link => [link.fileId, sources.get(link.fileId).bytes]));
    const result = resolveAssembly(manifest, input);
    const renamed = applySourceNames(result.manifest, sources);
    for (const link of result.manifest.links) expected.set(link.fileName, link.hash);
    await acceptOpen(result.document, { kind: 'assembly', manifest: result.manifest, fileName, directory, expected },
      check, result.changedPartIds.length, renamed);
  }

  async function resolveBundle(files, name, directory, check) {
    try {
      const target = directory ? await folderSources(directory, name, files) : openTree(files, name);
      const from = target.entries || files;
      target.sources = new Map([...target.expected.keys()].map(path => [path,from.get(path)]));
      target.directory = directory;
      if (target.drawing) target.drawingModelHash = host.hash(restoreModel(target.document, target.original));
      return target;
    } catch (error) {
      if (error.code !== 'MISSING_FILE') throw error;
      check();
      pending = { files, rootName: name };
      folderView = null;
      show();
      $('dl-missing').textContent = error.message;
      $('dl-locate').textContent = tr('重新指定參照檔','Locate referenced file');
      return null;
    }
  }

  function previewSources(target, accept) {
    const changes = new Set([...target.changed, ...target.renamed.map(([,name]) => name)]);
    const panel = $('dl-review');
    panel.hidden = false;
    const occurrences = target.kind === 'assembly' ? instanceCounts(target.document) : new Map();
    const items = element('ul');
    const links = new Map(target.manifest?.links.map(link => [link.fileName,link]));
    const names = new Map(target.renamed.map(([before,after]) => [after,before]));
    for (const name of changes) {
      const part = links.get(name);
      const count = part ? occurrences.get(part.partId) ?? 0 : 0;
      items.append(element('li', (names.has(name) ? names.get(name) + ' → ' : '') + name
        + (count ? tr(' · 影響 ' + count + ' 個位置',' · ' + count + ' placements') : '')));
    }
    const drawing = target.drawing ? target.rootName : target.document.extensions?.drawingBook?.title;
    if (drawing) items.append(element('li', tr('重新計算工程圖 · ','Recalculate drawing · ') + drawing));
    const yes = element('button',tr('確認套用','Apply changes'),'dl-primary');
    const no = element('button',tr('取消','Cancel'));
    yes.id = 'dl-apply-update';
    no.onclick = () => { panel.hidden = true; summary(tr('已保留目前設計。','Current design retained.')); };
    yes.onclick = () => run(async () => {
      if (target.directory) {
        const snapshot = await readFolder(target.directory, target.expected.keys());
        if ([...target.expected].some(([path,hash]) => !snapshot.has(path) || studioSha256BytesHex(snapshot.get(path)) !== hash)) {
          throw new Error(tr('預覽後來源又有變更，請重新核對。','Sources changed after preview. Check again.'));
        }
      }
      await accept();
    });
    const buttons = element('div', null,'dl-actions');
    buttons.append(no,yes);
    panel.replaceChildren(element('strong',tr('核對來源變更','Review updates')),items,buttons);
    summary('');
    panel.scrollIntoView({block:'nearest'});
    yes.focus();
  }

  async function loadTree(files,name,directory,check) {
    const target = await resolveBundle(files,name,directory,check);
    if (!target) return;
    const accept = async () => {
      await acceptOpen(target.document,target,check,target.changed.length,!!target.renamed.length);
      if (target.drawing) host.drawing();
    };
    if (target.changed.length || target.renamed.length) return previewSources(target,accept);
    await accept();
  }

  async function openSet(files, directory, check) {
    const roots = [...files.keys()].filter(isAssembly);
    const drawings = [...files.keys()].filter(isDrawing);
    if (files.entryPoint || drawings.length === 1) return loadTree(files,files.entryPoint || drawings[0],directory,check);
    if (drawings.length || roots.length > 1) {
      const panel = $('dl-review');
      panel.hidden = false;
      panel.replaceChildren(element('strong',tr('要開啟哪份主文件？','Choose the main document')));
      for (const name of [...drawings,...roots]) {
        const button = element('button', name);
        button.onclick = () => run((_,again) => loadTree(files,name,directory,again));
        panel.append(button);
      }
      summary('');
      panel.scrollIntoView({block:'nearest'});
      return;
    }
    if (roots.length && readEnvelope(roots[0],files.get(roots[0])).format === 'datumleaf.assembly/v2') {
      return loadTree(files,roots[0],directory,check);
    }
    if (!roots.length && files.size === 1) {
      const [[fileName, bytes]] = files;
      const { document, fileId } = readPart(bytes);
      const expected = new Map([[fileName, studioSha256BytesHex(bytes)]]);
      await acceptOpen(document, { kind: 'part', fileId, fileName, directory, expected }, check, 0);
      return;
    }
    if (roots.length !== 1) throw new Error(tr('請選一份 .dasm 與需要的 .dpart，或單獨開啟一份零件。', 'Select one .dasm with its .dpart files, or one part.'));
    const fileName = roots[0];
    const bytes = files.get(fileName);
    const manifest = readAssembly(bytes);
    const expected = new Map([[fileName, studioSha256BytesHex(bytes)]]);
    const parts = directory ? await readFolder(directory, manifest.links.map(link => link.fileName))
      : new Map([...files].filter(([name]) => isPart(name)));
    check();
    const sources = directory ? new Map() : addSources([], parts);
    const mismatches = [];
    if (directory) for (const link of manifest.links) {
      const bytes = parts.get(link.fileName);
      if (!bytes) continue;
      if (partFileId(bytes) === link.fileId) sources.set(link.fileId, { bytes });
      else mismatches.push(link.fileName);
    }
    await resolveOpen({ fileName, manifest, sources, directory, expected }, check);
    if (mismatches.length) summary(mismatches[0] + tr(' 的檔名相同但零件識別碼不同，請尋找原始零件。',' has a different part identity. Locate the original part.'), true);
  }

  function openFiles(files) {
    if (files.length > 1 && files.every(file => isPart(file.name))) return offerFiles(files);
    return run(async (_, check) => {
      pending = null;
      const zip = files.find(file => /\.zip$/i.test(file.name));
      if (zip && (files.length !== 1 || zip.size > MAX_ZIP_BYTES)) {
        throw new Error(tr('一次只能開啟一個符合大小限制的 ZIP。', 'Open a single ZIP within the size limit.'));
      }
      const entries = zip ? unpackFiles(new Uint8Array(await zip.arrayBuffer())) : await readFiles(files);
      await openSet(entries, null, check);
    });
  }

  function locate(files) {
    run(async (_, check) => {
      if (pending.rootName) {
        const selected = await readFiles(files);
        return loadTree(new Map([...pending.files,...selected]),pending.rootName,null,check);
      }
      const sources = addSources(pending.sources, await readFiles(files));
      const found = pending.manifest.links.some(link => !pending.sources.has(link.fileId) && sources.has(link.fileId));
      if (!found) throw new Error(tr('選取的檔案不符合缺少的零件。', 'None of the missing parts matched.'));
      const directory = await matchDirectory(pending.directory, sources);
      await resolveOpen({ ...pending, sources, directory }, check);
    });
  }

  function fromFolder(directory, name) {
    run(async (_, check) => {
      const files = await readFolder(directory, [name]);
      if (!files.size) throw new Error(tr('找不到檔案。', 'File not found.'));
      await openSet(files, directory, check);
    });
  }

  async function applyAssembly(result, state, check, label, binding) {
    check();
    summary(tr('正在核對零件及配合…', 'Validating parts and mates…'));
    await rebuild(signal => state.doc.projectId === result.document.projectId
      ? host.change(result.document, label, signal)
      : host.open(result.document, binding.fileName, true, signal));
    setActive({ ...binding, kind: 'assembly', manifest: result.manifest, modules: binding.modules || modules });
    finish(label);
  }

  function bindingFor(result) {
    if (active?.kind === 'assembly') return active;
    const name = result.document.name.replace(/[<>:"/\\|?*\p{Cc}\p{Cs}\p{Bidi_Control}\u2028\u2029]/gu, '_').replace(/^[ .]+|[ .]+$/g, '').slice(0, 120);
    return {
      fileName: safeName((name || 'Assembly') + '.dasm'),
      directory: active?.directory, expected: active?.expected || new Map(),
    };
  }

  function convert(state, check, settings = null) {
    requireExact(state);
    const result = createAssembly(state.doc, active?.fileId, active?.fileName);
    if (settings) {
      const root = result.document.assemblyDefinitions[0];
      root.name = result.document.name = settings.name;
      Object.assign(root.occurrences[0], { name: settings.occurrenceName, fixed: settings.fixed });
    }
    return applyAssembly(result, state, check, tr('已建立組合件。', 'Assembly created.'), bindingFor(result));
  }

  function orientation() {
    return ['x','y','z'].map(axis => $('dl-r' + axis)?.valueAsNumber ?? 0);
  }

  function insert(files, partId = null) {
    const position = ['x','y','z'].map(axis => $('dl-' + axis).valueAsNumber);
    const pitch = $('dl-pitch')?.valueAsNumber;
    run(async (state, check) => {
      requireExact(state);
      if (!position.every(Number.isFinite)) throw new Error(tr('請填入完整的 X、Y、Z 座標。', 'Enter X, Y and Z coordinates.'));
      if (files?.length > 1 && !Number.isFinite(pitch)) throw new Error(tr('請輸入沿 X 軸的間距。','Enter the spacing along X.'));
      if (partId) {
        const baseTransform = placementMatrix(position,orientation());
        const candidate = createStudioV5ComponentOccurrence(state.doc, {
          id: 'occurrence-' + crypto.randomUUID(), definition: { kind: 'part', partId }, baseTransform,
        });
        const label = tr('已新增共用實例。', 'Shared instance added.');
        await rebuild(signal => host.change(candidate, label, signal));
        return finish(label);
      }
      const sources = await readFiles(files);
      check();
      const base = active?.kind === 'part' ? createAssembly(state.doc, active.fileId, active.fileName) : null;
      const result = attachParts(base?.document || state.doc, base?.manifest || draft || active?.manifest, sources, position, pitch, orientation());
      const binding = { ...bindingFor(result) };
      if (binding.directory) {
        const names = result.manifest.links.map(link => link.fileName).filter(name => sources.has(name) && !binding.expected.has(name));
        binding.expected = new Map(binding.expected);
        for (const [name, bytes] of await readFolder(binding.directory, names)) {
          const hash = studioSha256BytesHex(bytes);
          if (hash !== studioSha256BytesHex(sources.get(name))) throw new Error(tr('資料夾內已有不同的同名零件。', 'A different file has the same name in the folder.') + ' ' + name);
          binding.expected.set(name, hash);
        }
      }
      await applyAssembly(result, state, check, tr('已插入 ' + files.length + ' 個零件。', 'Inserted parts: ' + files.length), binding);
    });
  }

  function refreshProject(files, relocate = false) {
    return run(async (state, check) => {
      requireExact(state);
      const current = active;
      if (current.accepted !== state.hash) throw new Error(tr('目前設計也有變更，請先另存備份並確認版本。','Save a backup and resolve your local edits first.'));
      let target;
      if (files) {
        const zip = files.find(file => /\.zip$/i.test(file.name));
        if (zip && (files.length !== 1 || zip.size > MAX_ZIP_BYTES)) throw new Error(tr('請選擇單一 ZIP。','Select one ZIP file.'));
        const incoming = zip ? unpackFiles(new Uint8Array(await zip.arrayBuffer())) : await readFiles(files);
        const combined = new Map(current.sources);
        const ids = new Map([...combined].map(([name,data]) => [readEnvelope(name,data).fileId,name]));
        const selected = new Set();
        for (const [path, data] of incoming) {
          const id = readEnvelope(path,data).fileId;
          const before = ids.get(id);
          if (!before || selected.has(id)) throw new Error(tr('來源識別碼不符或有重複版本。','The source is unrelated or duplicated.'));
          selected.add(id);
          if (relocate && before !== path && combined.has(path)) throw new Error(tr('重新指定的路徑已有其他檔案。','The new path is already used.'));
          if (relocate) combined.delete(before);
          combined.set(relocate ? path : before,data);
        }
        target = openTree(combined,current.rootName || current.fileName);
        target.sources = combined;
        target.directory = null;
      } else {
        target = await resolveBundle(new Map(),current.rootName || current.fileName,current.directory,check);
        if (!target) return;
      }
      check();
      if (target.fileId !== (current.fileId || current.manifest?.document.projectId)
          || target.drawing?.fileId !== current.drawing?.fileId) {
        throw new Error(tr('主文件識別碼已改變。請重新開檔。','The source identity changed. Open it explicitly.'));
      }
      target.document.projectId = state.doc.projectId;
      target.changed = [...target.expected.keys()].filter(name => target.expected.get(name) !== current.expected.get(name));
      if (!target.changed.length && !target.renamed.length) return summary(tr('來源沒有變更。','Sources are current.'));
      if (target.drawing) target.drawingModelHash = host.hash(restoreModel(target.document,target.original));
      previewSources(target, async () => {
        check();
        const label = tr('已更新相依文件。檢查完成後請儲存。','References updated. Review and save.');
        await rebuild(signal => host.change(target.document,label,signal));
        setActive(target);
        finish(label);
      });
    });
  }

  function importModule(files) {
    const position = ['x','y','z'].map(axis => $('dl-' + axis).valueAsNumber);
    const replaceId = $('dl-replace-module')?.value;
    return run(async (state, check) => {
      requireExact(state);
      if (!position.every(Number.isFinite)) throw new Error(tr('請輸入有效座標。','Enter finite coordinates.'));
      const zip = files.find(file => /\.zip$/i.test(file.name));
      if (zip && (files.length !== 1 || zip.size > MAX_ZIP_BYTES)) throw new Error(tr('請選擇單一 ZIP。','Select one ZIP file.'));
      const data = zip ? unpackFiles(new Uint8Array(await zip.arrayBuffer())) : await readFiles(files);
      const roots = [...data.keys()].filter(isAssembly);
      const name = data.entryPoint || (roots.length === 1 ? roots[0] : null);
      if (!name || !isAssembly(name)) throw new Error(tr('請選擇組合件 ZIP 或一份 .dasm 與相依檔案。','Choose an assembly ZIP or a .dasm with its dependencies.'));
      const source = openTree(data,name);
      if (source.changed.length) throw new Error(tr('子組合件的來源有變動。請先開啟、核對並儲存。','Open and refresh this module before inserting it.'));
      const empty = state.doc.rootDocument.kind === 'part' && !state.doc.parameters.length && state.doc.partDefinitions.every(part => !part.features.length && !part.sketches.length && !part.parameters.length && !part.referenceGeometry.length);
      const result = empty ? parentAssembly(source,tr('整機','Main assembly'),position,orientation())
        : assembleModule(state.doc,draft || active?.manifest,source,position,replaceId || null,orientation());
      const combined = new Map(modules);
      for (const [id, module] of source.modules) {
        if (combined.has(id) && combined.get(id).fileId !== module.fileId) throw new Error(tr('模組識別碼不一致。','Module identity mismatch.'));
        if (!combined.has(id)) combined.set(id,module);
      }
      const binding = { ...bindingFor(result), modules:combined };
      if (binding.directory) {
        binding.expected = new Map(binding.expected);
        const existing = await readFolder(binding.directory, data.keys());
        for (const [path, content] of existing) {
          if (studioSha256BytesHex(data.get(path)) !== studioSha256BytesHex(content)) throw new Error(tr('資料夾已有不同版本 · ','Another version exists · ') + path);
          binding.expected.set(path,studioSha256BytesHex(content));
        }
      }
      await applyAssembly(result,state,check,replaceId ? tr('已替換模組。','Module replaced.') : tr('已插入模組。','Module inserted.'),binding);
    });
  }

  function refresh(files, relocate = false) {
    run(async (state, check) => {
      requireExact(state);
      const { directory, manifest, expected } = active;
      const incoming = files ? await readFiles(files) : await readFolder(directory, manifest.links.map(link => link.fileName));
      check();
      if (!files && incoming.size !== manifest.links.length) throw new Error(tr('資料夾缺少零件。可用「重新指定」選擇移動的檔案。', 'Missing parts. Use Locate to select moved files.'));
      const fresh = addSources([], incoming);
      const old = keyed(manifest.links);
      const current = split(state);
      const local = keyed(current.parts);
      const nextExpected = new Map(expected);
      const destination = relocate ? await matchDirectory(directory, fresh) : directory;
      check();
      const input = new Map(current.parts.map(part => [part.fileId, part.bytes]));
      let count = 0;
      for (const { fileId, fileName, bytes } of fresh.values()) {
        const before = old.get(fileId);
        if (!before || !local.has(fileId)) throw new Error(tr('無法連結這個零件。', 'No matching part.') + ' ' + fileName);
        if (!files && fileName !== before.fileName) throw new Error(tr('零件檔名與連結不符。', 'Linked file name mismatch.'));
        const hash = studioSha256BytesHex(bytes);
        const edited = local.get(fileId).hash;
        const original = expected.get(before.fileName) ?? before.hash;
        if (hash !== original && hash !== edited && edited !== original) {
          throw new Error(tr('兩邊都改過這個零件。請先下載備份，再決定使用哪一份。', 'Both copies changed. Save a backup before resolving.') + ' ' + fileName);
        }
        if (relocate) nextExpected.delete(before.fileName);
        nextExpected.set(relocate ? fileName : before.fileName, hash);
        if (hash === original || hash === edited) continue;
        input.set(fileId, bytes);
        count++;
      }
      if (!count && !relocate) {
        active.expected = nextExpected;
        return summary(tr('來源零件沒有新變更。', 'No new changes in the source files.'));
      }
      const result = resolveAssembly(current.manifest, input);
      const renamed = relocate && applySourceNames(result.manifest, fresh);
      const updated = { ...active, directory: destination, expected: nextExpected };
      if (!count) {
        setActive({ ...updated, manifest: result.manifest });
        if (renamed) host.receipt(null, null);
        return finish(renamed ? tr('已重新指定來源，請儲存組合件。', 'Source linked. Save the assembly.')
          : tr('已核對零件來源。', 'Source verified.'));
      }
      await applyAssembly(result, state, check,
        tr('已更新 ' + count + ' 份零件，所有共用實例已同步。', 'Updated ' + count + ' parts and their instances.'),
        updated);
    });
  }

  function show() {
    const state = host.current();
    const assembly = state.doc.rootDocument.kind === 'assembly';
    const nested = state.shared || state.doc.metadata?.editContext;
    const rootPart = !assembly && state.doc.partDefinitions[0];
    const empty = rootPart && !rootPart.features.length && !rootPart.sketches.length && !rootPart.parameters.length
      && !rootPart.referenceGeometry.length && !state.doc.parameters.length && !state.doc.resources.length && !state.doc.materials.length;
    const kind = assembly ? tr('組合件', 'Assembly') : tr('零件', 'Part');
    const folder = Boolean(window.showDirectoryPicker);
    dialog.innerHTML = `
      <header><div><h2 id="dl-files-title">${tr('零件與組合件','Parts and assemblies')}</h2>
        <p>${tr('共用零件、子組合件與獨立工程圖','Shared parts, modules and linked drawings')}</p></div>
        <button id="dl-close" type="button" aria-label="${tr('關閉','Close')}" title="Esc">×</button></header>
      <div class="dl-content">
        <div class="dl-open-row"><button id="dl-open">${tr('開啟分檔或 ZIP','Open files or ZIP')}</button>
          <button id="dl-folder-open" ${folder ? '' : 'hidden'}>${tr('開啟資料夾','Open folder')}</button>
          <button id="dl-snapshot">${tr('下載單檔備份','Download snapshot')} .mcad</button></div>
        <div id="dl-problem" ${pending ? '' : 'hidden'}><p id="dl-missing"></p><button id="dl-locate">${tr('尋找缺少的零件','Locate missing parts')}</button></div>
        <div id="dl-review" hidden></div>
        <div id="dl-folder-list" ${folderView ? '' : 'hidden'}></div>
        <section class="dl-current"><div class="dl-current-name"><span>${kind}</span><strong id="dl-title"></strong></div>
          <p id="dl-location"></p><div class="dl-actions">
          <button id="dl-folder-save" class="dl-primary" ${folder ? '' : 'hidden'}>${active?.directory ? tr('儲存變更','Save changes') : tr('儲存至資料夾','Save to folder')}</button>
          <button id="dl-another" ${active?.directory ? '' : 'hidden'}>${tr('另存至新資料夾','Save to new folder')}</button>
          <button id="dl-portable">${assembly ? tr('下載分檔包 .zip','Download .zip') : tr('下載零件 .dpart','Download .dpart')}</button>
          <button id="dl-copy" ${assembly || active?.kind === 'part' ? '' : 'hidden'}>${assembly ? tr('複製整套設備','Copy project') : tr('下載獨立複本','Download independent copy')}</button>
          <button id="dl-create" ${assembly ? 'hidden' : ''}>${empty ? tr('選零件建立組合件','Start assembly from file') : tr('從此零件建立組合件','Make assembly from part')}</button>
          <button id="dl-return" ${nested ? '' : 'hidden'}>${tr('返回組合件','Return to assembly')}</button></div>
        </section>
        <div class="dl-insert"><strong>${tr('插入位置','Insert at')} <small>mm</small></strong>
          ${['x','y','z'].map(axis => `<label>${axis.toUpperCase()}<input type="number" step="any" value="0" id="dl-${axis}"></label>`).join('')}
          <button id="dl-add">${tr('插入零件檔','Insert part file')}</button>
          <details class="dl-orientation"><summary>${tr('旋轉方向','Rotation')} · °</summary>
            <div>${['x','y','z'].map(axis => '<label>R'+axis.toUpperCase()+'<input type="number" step="any" value="0" id="dl-r'+axis+'"></label>').join('')}</div>
            <small>${tr('先繞 X、Y、Z 軸依序旋轉，再移到插入位置。','Rotate around X, Y, then Z before translation.')}</small>
          </details></div>
        <details id="dl-structure" ${!assembly || active?.drawing ? 'hidden' : ''}><summary>${tr('子組合件與資料夾','Modules and folders')}</summary>
          <div class="dl-info">${tr('輸入相對於專案根目錄的檔名，例如 共用/底板.dpart。變更路徑會寫入新檔並保留原檔。','Enter paths from the project folder, e.g. parts/plate.dpart. Moving a file keeps its original.')}</div>
          <div id="dl-path-list"></div>
        </details>
        <details id="dl-sheets" ${empty ? 'hidden' : active?.drawing ? 'open' : ''}><summary>${tr('獨立工程圖','Linked drawings')} <small>.ddrw</small></summary>
          <div class="dl-info">${tr('圖紙記錄視圖、標註和組態，開啟時從連結的模型重新計算。可為同一模型另存多份圖紙。','Each drawing keeps views, annotations and configuration, and reads geometry from its source model.')}</div>
          <label class="dl-filename">${tr('圖紙檔名','Drawing name')}<input id="dl-drawing-name" maxlength="200">.ddrw</label>
          <div class="dl-actions">
            <button id="dl-drawing-folder" ${folder ? '' : 'hidden'}>${tr('存入資料夾','Save to folder')}</button>
            <button id="dl-drawing-pack" class="dl-primary">${tr('下載圖紙與模型 ZIP','Download drawing ZIP')}</button>
            <button id="dl-drawing-only">${tr('只下載圖紙','Download .ddrw')}</button>
            <button id="dl-drawing-open">${tr('編輯圖紙','Edit sheets')}</button>
          </div>
        </details>
        <section class="dl-library" ${assembly ? '' : 'hidden'}>
          <div class="dl-tools"><strong id="dl-count"></strong>
            <input id="dl-search" type="search" placeholder="${tr('零件名稱、料號或檔名','Name, part number or file')}" aria-label="${tr('搜尋零件','Search parts')}">
            <button id="dl-refresh" ${active?.manifest ? '' : 'hidden'}>${tr('更新連結','Refresh links')}</button>
            <button id="dl-relink" ${active?.manifest ? '' : 'hidden'}>${tr('重新指定','Locate')}</button>
          </div>
          <div id="dl-rows"></div>
        </section>
        <div class="dl-info">${assembly ? tr('開啟 .dasm 時，一起選取 .dpart，或直接開啟整個資料夾。下載 ZIP 後可解壓逐件編輯。','Select a .dasm with its .dpart files or open the folder. Extract the ZIP to edit individual parts.')
          : tr('零件檔可獨立編輯。插入同一份檔案會共用設計，修改後使用「更新連結」同步。','Edit parts independently. Insert the same file to share its design, then refresh its links.')}</div>
      </div><p id="dl-status" role="status" hidden></p>`;
    dialog.append(picker);
    $('dl-title').textContent = state.doc.name;
    if (!empty && !nested && state.exact) {
      $('dl-x').value = String(host.suggestedOffset());
      $('dl-x').title = tr('預設放在模型右側。輸入 0 可對齊原點。', 'Defaults to the right of the model. Enter 0 for the origin.');
    }
    $('dl-location').textContent = active ? (active.directory ? active.directory.name + ' / ' : '') + (active.drawing ? active.rootName + ' → ' : '') + active.fileName
      : assembly ? tr('儲存為 .dasm 和每種零件的 .dpart','Save a .dasm and one .dpart per part definition')
        : tr('儲存為獨立零件檔 .dpart','Save as a standalone .dpart file');
    if (!empty && !nested && !active?.expected.has(active.fileName)) {
      const field = element('label', tr('檔名','File name'), 'dl-filename');
      const name = element('input');
      name.id = 'dl-name';
      name.maxLength = 150;
      name.value = sourceName(state, state.doc.rootDocument.kind).replace(/\.(?:dpart|dasm)$/i, '');
      field.append(name, element('span', assembly ? '.dasm' : '.dpart'));
      $('dl-location').replaceChildren(field);
    }
    $('dl-close').onclick = () => {
      if (calculation) calculation.abort();
      else dialog.close();
    };
    $('dl-open').onclick = () => choose('.dpart,.dasm,.ddrw,.zip', true, openFiles);
    $('dl-locate').onclick = () => choose(pending?.rootName ? '.dpart,.dasm,.ddrw' : '.dpart', true, locate);
    $('dl-folder-open').onclick = () => run(async (_, check) => {
      const directory = await selectDirectory('read');
      const interrupted = await interruptedSave(directory);
      if (interrupted) {
        const panel = $('dl-review');
        panel.hidden = false;
        const resume = element('button',tr('核對並完成儲存','Verify and resume save'));
        resume.onclick = () => run(async () => {
          if (directory.requestPermission && await directory.requestPermission({mode:'readwrite'}) !== 'granted') throw new Error(tr('未取得寫入權限。','Write permission denied.'));
          await resumeSave(directory);
          panel.hidden = true;
          summary(tr('已完成儲存。請重新開啟資料夾。','Saved. Reopen the folder.'));
        });
        panel.replaceChildren(element('strong', tr('發現中斷的儲存作業','Interrupted save')),
          element('p',interrupted.pending.slice(0,8).map(item => item.name).join(' · ')),resume);
        return summary(tr('將逐檔比對，不會覆寫其他變更。','Files edited separately will not be overwritten.'));
      }
      const names = await listFolder(directory,true);
      check();
      if (!names.length) throw new Error(tr('資料夾中找不到分檔。', 'No part or assembly files here.'));
      pending = null;
      folderView = { directory, names };
      show();
    });
    $('dl-folder-save').onclick = () => saveLinked('folder');
    $('dl-another').onclick = () => saveLinked('another-folder');
    $('dl-portable').onclick = () => saveLinked('download');
    $('dl-copy').onclick = () => saveLinked('copy');
    $('dl-create').onclick = () => empty ? $('dl-add').click() : run(convert);
    if (empty) {
      $('dl-portable').hidden = true;
      $('dl-folder-save').hidden = true;
      $('dl-location').textContent = tr('開啟一個零件，或選擇第一個零件開始組裝。','Open a part or choose the first component to assemble.');
    }
    $('dl-return').onclick = () => { dialog.close(); host.returnToAssembly(); };
    $('dl-snapshot').onclick = () => { if (host.snapshot()) dialog.close(); };
    $('dl-add').onclick = () => choose('.dpart', true, files => files.length === 1 ? insert(files) : offerFiles(files));
    $('dl-add').title = tr('可一次選取多份 .dpart 零件檔。','Select one or more .dpart files.');
    const blocked = nested || !state.exact;
    if ((empty || assembly) && !active?.drawing) {
      const button = element('button',tr('插入子組合件','Insert module'));
      button.id = 'dl-add-module';
      button.title = tr('選取子組合件 ZIP 或 .dasm 及其來源檔。','Select a ZIP or a .dasm with its source files.');
      button.onclick = () => choose('.dasm,.dpart,.zip',true,importModule);
      $('dl-add').after(button);
      if (assembly) {
        const root = state.doc.assemblyDefinitions.find(item => item.id === state.doc.rootDocument.assemblyId);
        const children = root.occurrences.filter(item => item.definition.kind === 'assembly');
        if (children.length) {
          const select = element('select');
          select.id = 'dl-replace-module';
          select.setAttribute('aria-label',tr('子組合件操作','Module action'));
          select.add(new Option(tr('新增一件','Insert new'),''));
          for (const child of children) select.add(new Option(tr('替換 · ','Replace · ') + child.name,child.id));
          select.onchange = () => { button.textContent = select.value ? tr('選檔替換','Replace from file') : tr('插入子組合件','Insert module'); };
          button.before(select);
        }
      }
    }
    $('dl-structure').ontoggle = () => {
      if (!$('dl-structure')?.open || blocked || $('dl-path-list').childElementCount) return;
      try { renderStructure(state); } catch (error) { summary(error.message,true); }
    };
    const drawName = $('dl-drawing-name');
    drawName.value = active?.drawing ? active.rootName.replace(/\.ddrw$/i,'') : sourceName(state,state.doc.rootDocument.kind).replace(/\.[^.]+$/i,'');
    $('dl-drawing-pack').onclick = () => saveLinked('download',true);
    $('dl-drawing-folder').onclick = () => saveLinked('folder',true);
    $('dl-drawing-only').onclick = () => saveLinked('drawing-only',true);
    $('dl-drawing-open').onclick = () => { dialog.close(); host.drawing(); };
    for (const id of ['dl-drawing-folder','dl-drawing-pack','dl-drawing-only']) {
      $(id).disabled = blocked || !state.doc.extensions?.drawingBook;
    }
    if (!state.doc.extensions?.drawingBook) $('dl-sheets').querySelector('.dl-info').textContent =
      tr('先按「編輯圖紙」建立圖紙集，再回到這裡儲存獨立工程圖。','Use Edit sheets to initialize a drawing set first.');
    $('dl-refresh').onclick = () => active.directory ? refresh() : choose('.dpart', true, refresh);
    $('dl-relink').onclick = () => choose('.dpart', true, files => refresh(files, true));
    if (active?.sources && (active.drawing || modules.size)) {
      const review = $('dl-refresh');
      review.hidden = false;
      review.onclick = () => active.directory ? refreshProject() : choose('.dpart,.dasm,.ddrw,.zip',true,refreshProject);
      $('dl-relink').onclick = () => choose('.dpart,.dasm,.ddrw',true,files => refreshProject(files,true));
      if (active.drawing) {
        $('dl-sheets').querySelector('.dl-actions').append(review);
        dialog.querySelector('.dl-insert').hidden = true;
        $('dl-create').hidden = true;
        $('dl-copy').hidden = true;
      }
    }
    if (folderView) {
      const { directory, names } = folderView;
      const area = $('dl-folder-list');
      const field = element('input');
      field.type = 'search';
      field.placeholder = tr('搜尋資料夾中的檔案','Search files in folder');
      field.setAttribute('aria-label', field.placeholder);
      const results = element('div', null, 'dl-folder-results');
      area.append(field, results);
      names.sort((a, b) => Number(isAssembly(b)) - Number(isAssembly(a)) || a.localeCompare(b));
      searchableList(field, results, names.map(name => ({ name, search: name.normalize('NFKC').toLowerCase() })), ({ name }) => {
        const item = element('button', name);
        item.onclick = () => fromFolder(directory, name);
        return item;
      });
    }
    if (assembly) renderParts(state);
    if (sourceWarning) summary(sourceWarning,true);
    if (!dialog.open) dialog.showModal();
    if (nested || !state.exact) {
      for (const control of dialog.querySelectorAll('.dl-current button:not(#dl-return),.dl-insert button,.dl-tools button')) control.disabled = true;
      summary(nested ? tr('請先返回最上層組合件再儲存分檔。','Return to the top-level assembly before saving files.')
        : tr('完成精確重建後即可分檔。','Finish rebuilding the exact model to save linked files.'));
    }
  }

  function renderStructure(state) {
    const tree = projectFiles(state,pathInput('dl-name',sourceName(state,'assembly'),'.dasm'));
    modules = tree.modules;
    const rows = $('dl-path-list');
    const definitions = new Map(state.doc.assemblyDefinitions.map(item => [item.id,item]));
    const inputs = [...tree.modules.values()].filter(entry => entry.definitionId !== state.doc.rootDocument.assemblyId)
      .map(entry => ({ id:entry.definitionId, name:definitions.get(entry.definitionId).name, path:entry.fileName, module:true }))
      .concat(tree.links.map(link => ({id:link.partId,name:link.name,path:link.fileName})));
    const search = element('input');
    search.type = 'search';
    search.placeholder = tr('搜尋模組、零件或路徑','Search modules, parts or paths');
    search.setAttribute('aria-label',search.placeholder);
    rows.before(search);
    searchableList(search,rows,inputs.map(item => ({...item,search:(item.name+' '+item.path).normalize('NFKC').toLowerCase()})), item => {
      const row = element('div',null,'dl-path');
      const input = element('input');
      input.value = paths.get(item.id) || item.path;
      input.setAttribute('aria-label',item.name + tr(' 專案路徑',' project path'));
      input.oninput = () => paths.set(item.id,input.value);
      row.append(element('span',item.name),input);
      if (item.module) {
        const add = element('button',tr('再放一件','Place again'));
        add.onclick = () => run(async (live,check) => {
          const baseTransform = placementMatrix(['x','y','z'].map(axis => $('dl-'+axis).valueAsNumber),orientation());
          const candidate = createStudioV5ComponentOccurrence(live.doc,{id:'occurrence-'+crypto.randomUUID(),name:item.name,
            definition:{kind:'assembly',assemblyId:item.id},baseTransform});
          check();
          await rebuild(signal => host.change(candidate,tr('再放一件子組合件','Place module'),signal));
          finish(tr('已加入共用子組合件。','Shared module added.'));
        });
        const save = element('button',tr('下載模組','Download module'));
        save.onclick = () => run(async live => {
          const current = projectFiles(live,pathInput('dl-name',sourceName(live,'assembly'),'.dasm'));
          const root = current.modules.get(item.id).fileName;
          const required = openTree(current.files,root).expected;
          download(root.split('/').pop().replace(/\.dasm$/i,'.zip'),packFiles(new Map([...current.files].filter(([path]) => required.has(path))),root));
          summary(tr('已建立子組合件與相依檔案包。','Module ZIP ready.'));
        });
        row.append(add,save);
      }
      return row;
    });
  }

  function renderParts(state) {
    const counts = instanceCounts(state.doc);
    const links = new Map((draft || active?.manifest)?.links.map(link => [link.partId, link]));
    const rows = $('dl-rows');
    const parts = state.doc.partDefinitions;
    const entries = parts.map(part => {
      const link = links.get(part.id);
      const number = part.metadata?.partNumber || part.extensions?.partNumber || '';
      return { part, link, number, search: [part.name, number, link?.fileName, part.id].join(' ').normalize('NFKC').toLowerCase() };
    });
    searchableList($('dl-search'), rows, entries, ({part, link, number}) => {
        const row = element('div', null, 'dl-row');
        const text = element('div');
        text.append(element('strong', part.name), element('small', [number, link?.fileName || tr('內嵌零件','Embedded part')].filter(Boolean).join(' · ')));
        row.append(text, element('span', '× ' + (counts.get(part.id) || 0)));
        const edit = element('button', tr('編輯','Edit'));
        edit.onclick = () => { dialog.close(); host.edit(part.id); };
        const duplicate = element('button', tr('再放一件','Place again'));
        const exportPart = element('button', tr('下載','Download'));
        if (!state.exact || state.shared || state.doc.metadata?.editContext) edit.disabled = duplicate.disabled = exportPart.disabled = true;
        const extract = () => {
          const file = split(state).parts.find(item => item.partId === part.id);
          return [file.fileName, file.bytes];
        };
        duplicate.onclick = () => insert(null, part.id);
        exportPart.onclick = () => run(async () => {
          download(...extract());
          summary(tr('已建立零件下載。','Part download created.'));
        });
        const replace = element('button',tr('換檔','Replace file'));
        replace.disabled = edit.disabled || !!active?.drawing;
        replace.title = tr('所有共用位置一起替換，確認後下載成新檔案包。','Replace all shared instances. Save a new package.');
        replace.onclick = () => choose('.dpart',false,files=>run(async(live,check)=>{
          const data=(await readFiles(files)).values().next().value;
          const result=replaceLinkedPart(live.doc,draft || active?.manifest,part.id,data);
          check();
          const target = result.manifest.links.find(item=>item.partId===part.id);
          const accept = async () => {
            await applyAssembly(result,live,check,tr('已替換來源。請儲存新的 ZIP 或另存新資料夾。','Source replaced. Save a new package.'),{
              ...bindingFor(result),directory:null,expected:new Map(),sources:null,
            });
          };
          previewSources({...result, changed:[target.fileName],renamed:[[files[0].name,target.fileName]]},accept);
        }));
        row.append(edit, duplicate, exportPart, replace);
        return row;
    }, count => {
      $('dl-count').textContent = tr('零件定義 ', 'Parts ') + (count === parts.length ? count : count + ' / ' + parts.length);
    });
  }

  launcher.onclick = () => {
    if (host.current().ready) show();
    else host.notify(tr('請先完成目前的操作。', 'Finish the current operation first.'));
  };
  dialog.addEventListener('cancel', event => {
    if (busy) event.preventDefault();
    calculation?.abort();
  });
  dialog.addEventListener('close', () => { pending = null; folderView = null; picker.value = ''; });
  dialog.addEventListener('keydown', event => event.stopPropagation());
  function saveActive() {
    if (!active) return false;
    if (active.kind !== host.current().doc.rootDocument.kind) {
      show();
      return true;
    }
    saveLinked(active.directory ? 'folder' : 'download');
    return true;
  }
  window.addEventListener('keydown', event => {
    const key = event.key.toLowerCase();
    if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || !['s', 'o'].includes(key)) return;
    event.preventDefault();
    if (document.querySelector('dialog[open]') || event.repeat) return;
    if (key === 'o') open.click();
    else save.click();
  });
  const dropHint = element('div', null, 'dl-drop-hint');
  dropHint.hidden = true;
  document.body.append(dropHint);
  const isFileDrag = event => event.dataTransfer?.types.includes('Files');
  const canDrop = () => !busy && !document.querySelector('dialog[open]') && host.current().ready;
  window.addEventListener('dragover', event => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    const allowed = canDrop();
    event.dataTransfer.dropEffect = allowed ? 'copy' : 'none';
    if (!dropHint.hidden || !allowed) return;
    dropHint.textContent = tr('放開以選擇開啟方式', 'Drop to choose how to open');
    dropHint.hidden = false;
  });
  window.addEventListener('dragleave', event => {
    if (!event.relatedTarget) dropHint.hidden = true;
  });
  window.addEventListener('drop', event => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    dropHint.hidden = true;
    if (!canDrop()) return;
    const files = [...event.dataTransfer.files];
    const allowed = new Set(open.accept.toLowerCase().split(','));
    if (!files.length || files.some(file => !allowed.has(file.name.toLowerCase().slice(file.name.lastIndexOf('.'))))) {
      return host.notify(tr('請拖入設計檔案，或使用「開啟資料夾」。', 'Drop a supported file or use Open folder.'), true);
    }
    if (files.length > 1 && files.every(file => /\.(mcad|json|step|stp|brep|igs|iges)$/i.test(file.name))) return host.openFiles(files);
    if (files.length > 1 && !files.every(file => isPart(file.name) || isAssembly(file.name) || isDrawing(file.name))) {
      return host.notify(tr('一次可開啟一份組合件或多份零件。', 'Drop one assembly with its parts or multiple parts.'), true);
    }
    offerFiles(files);
  });

  function offerFiles(files) {
    if (busy) return;
    const state = host.current();
    if (!state.ready) return host.notify(tr('請先完成目前的操作。', 'Finish the current operation first.'));
    const parts = files.every(file => isPart(file.name));
    const batch = parts && files.length > 1;
    const allowInsert = parts && state.exact && !state.shared && !state.doc.metadata?.editContext;
    if (!dialog.open) show();
    if (batch && !allowInsert) return summary(tr('請先返回最上層並完成精確重建。','Return to the top level and finish rebuilding.'), true);
    const area = dialog.querySelector('.dl-content');
    const actions = element('div', null, 'dl-actions');
    const selected = files.find(f => isAssembly(f.name)) || files[0];
    $('dl-files-title').textContent = batch ? tr('批次插入零件', 'Insert multiple parts') : tr('開啟拖入的檔案', 'Open dropped files');
    dialog.querySelector('header p').hidden = true;
    const action = element('button', tr('開啟檔案', 'Open file'), 'dl-primary');
    action.id = 'dl-drop-open';
    action.onclick = () => {
      if (batch) dialog.close();
      else if (files.length > 1 || /\.(dpart|dasm|ddrw|zip)$/i.test(selected.name)) show();
      else dialog.close();
      host.openFiles(files);
    };
    if (batch) action.textContent = tr('在不同分頁開啟','Open in separate tabs');
    actions.append(action);
    if (allowInsert) {
      const add = element('button', batch ? tr('插入 ' + files.length + ' 個零件', 'Insert ' + files.length + ' parts') : tr('插入目前設計', 'Insert into current design'), batch ? 'dl-primary' : '');
      add.id = 'dl-drop-insert';
      add.onclick = () => insert(files);
      actions.append(add);
    }
    const cancel = element('button', tr('取消', 'Cancel'));
    cancel.onclick = () => dialog.close();
    actions.append(cancel);
    const positionRow = dialog.querySelector('.dl-insert');
    $('dl-add').remove();
    area.replaceChildren();
    if (batch) {
      const pitch = element('input');
      pitch.id = 'dl-pitch';
      pitch.type = 'number';
      pitch.step = 'any';
      pitch.value = '100';
      const label = element('label', tr('X 間距', 'Spacing X'));
      label.append(pitch);
      positionRow.append(label);
      const names = element('ol', null, 'dl-batch');
      for (const file of files) names.append(element('li', file.name));
      area.append(element('p', tr('第一件放在指定座標，其餘依清單順序沿 X 軸排列。', 'The first part starts at the specified coordinates. Remaining parts follow in order along X.')), names);
    } else {
      area.append(element('strong', selected.name), element('p', tr('開啟會切換目前設計。若有修改，建議先取消並儲存。', 'Opening replaces the current design. Cancel and save first if needed.')));
    }
    if (allowInsert) area.append(positionRow);
    area.append(actions);
    cancel.focus();
  }
  new MutationObserver(updateLauncher).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  updateLauncher();
  return {
    openFiles,
    outputWarning: () => sourceWarning || tr('連結已變更。請重新核對。','Review changed sources first.'),
    async allowOutput() {
      if (!active?.directory) return true;
      try { if (!(await detectChanges()).length) return true; } catch {}
      host.notify(sourceWarning || tr('來源核對失敗。','Source check failed.'),true);
      return false;
    },
    saveActive,
    saveCurrent:()=>saveLinked(active.directory ? 'folder' : 'download', !!active.drawing),
    progress: text => { if (calculation) summary(text); },
    busy: () => busy,
    snapshot: () => ({ active, paths, modules, sourceWarning }),
    restore(saved) {
      setActive(null);
      if (saved) {
        ({ active, paths, modules, sourceWarning } = saved);
        updateLauncher();
      }
    },
    reset: () => setActive(null),
    isLinkedPart: () => active?.kind === 'part',
    createFromPart: settings => run((state, check) => convert(state, check, settings)),
  };
}
