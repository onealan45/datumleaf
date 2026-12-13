import { attachPart, createAssembly, partFileId, readAssembly, readPart, resolveAssembly, splitAssembly, writePart } from './studio-linked-documents.js';
import { MAX_ZIP_BYTES, listFolder, packFiles, readFiles, readFolder, safeName, unpackFiles, writeFolder } from './studio-linked-storage.js';
import { studioSha256BytesHex } from './studio-sha256.js';
import { createStudioV5ComponentOccurrence } from './studio-v5-runtime-document.js';
import { studioV5IdentityMatrix, solveStudioV5Assembly } from './studio-v5-assembly.js';

const tr = (zh, en) => document.documentElement.lang === 'en' ? en : zh;
const isPart = name => /\.dpart$/i.test(name);
const isAssembly = name => /\.dasm$/i.test(name);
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
    const fileName = safeName(sources.get(link.fileId)?.fileName ?? link.fileName);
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

export function mountLinkedWorkspace(host) {
  const save = document.getElementById('bw-save-file');
  const open = document.getElementById('bw-open-file');
  open.accept += ',.dpart,.dasm,.zip';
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

  function split(state) {
    const result = splitAssembly(state.doc, draft || active?.manifest);
    draft = result.manifest;
    return result;
  }

  function updateLauncher() {
    launcher.querySelector('.dl-file-label').textContent = active?.kind === 'part' ? tr('零件檔', 'Part')
      : active?.kind === 'assembly' ? tr('組合檔', 'Assembly') : tr('分檔', 'Files');
    launcher.title = tr('零件與組合件 · 分檔儲存、插入及更新', 'Part and assembly files · Save, insert and refresh') + ' (.dpart / .dasm / ZIP)';
    launcher.setAttribute('aria-label', launcher.title);
    save.title = active ? active.directory
      ? tr('儲存分檔變更到已連結的資料夾', 'Save changes to the linked folder')
      : tr('下載目前零件或組合件檔案包', 'Download current part or assembly package')
      : tr('儲存完整 .mcad 專案', 'Save a complete .mcad project');
  }

  function setActive(next) {
    draft = null;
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
    dialog.querySelectorAll('button, input:not([type=file])').forEach(node => {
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

  function saveLinked(mode) {
    return run(async (state, check) => {
      requireExact(state);
      const kind = state.doc.rootDocument.kind;
      const connected = active?.kind === kind ? active : null;
      const extension = kind === 'part' ? '.dpart' : '.dasm';
      const input = $('dl-name');
      const stem = input ? input.value.trim().replace(/\.(?:dpart|dasm)$/i, '').trim() : '';
      if (input && (!stem || /[. ]$/.test(stem))) throw new Error(tr('請輸入有效的檔名。','Enter a valid file name.'));
      const fileName = safeName(input ? stem + extension : sourceName(state, kind));
      let directory = mode === 'folder' ? connected?.directory : null;
      if (directory?.requestPermission && await directory.requestPermission({ mode: 'readwrite' }) !== 'granted') {
        throw new Error(tr('資料夾未授權寫入，請選擇其他資料夾或使用下載。', 'Write permission denied. Use a different folder or download.'));
      }
      if (mode === 'another-folder' || (mode === 'folder' && !directory)) directory = await selectDirectory('readwrite');
      check();
      const files = new Map();
      const next = { kind, fileName, directory, expected: new Map() };
      if (kind === 'part') {
        const output = writePart(state.doc, mode === 'copy' ? undefined : connected?.fileId);
        next.fileId = output.fileId;
        files.set(fileName, output.bytes);
      } else {
        const output = split(state);
        next.manifest = output.manifest;
        for (const part of output.parts) {
          files.set(part.fileName, part.bytes);
          next.expected.set(part.fileName, part.hash);
        }
        files.set(fileName, output.bytes);
      }
      next.expected.set(fileName, studioSha256BytesHex(files.get(fileName)));
      let message;
      if (directory) {
        const expected = connected?.directory === directory ? connected.expected : new Map();
        const result = await writeFolder(directory, files, expected);
        message = tr('已寫入 ' + result.written.length + ' 個檔案，略過 ' + result.unchanged.length + ' 個未變更檔案。',
          'Saved ' + result.written.length + ' files. Skipped ' + result.unchanged.length + ' unchanged files.');
      } else {
        if (kind === 'assembly') download(fileName.replace(/\.dasm$/i, '.zip'), packFiles(files));
        else download(mode === 'copy' ? fileName.replace(/\.dpart$/i, '-copy.dpart') : fileName, files.get(fileName));
        message = kind === 'assembly' ? tr('已建立 ZIP。解壓後可逐件編輯，也可直接開啟 ZIP。', 'ZIP ready. Open it directly or extract to edit parts.')
          : tr('已建立零件下載。請確認檔案已存到磁碟。', 'Check the downloaded part on disk.');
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

  async function openSet(files, directory, check) {
    const roots = [...files.keys()].filter(isAssembly);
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
    const parts = new Map([...files].filter(([name]) => isPart(name)));
    if (directory) {
      for (const [name, data] of await readFolder(directory, manifest.links.map(link => link.fileName))) {
        parts.set(name, data);
      }
    }
    check();
    const sources = directory
      ? new Map(manifest.links.filter(link => parts.has(link.fileName)).map(link => [link.fileId, { bytes: parts.get(link.fileName) }]))
      : addSources([], parts);
    await resolveOpen({ fileName, manifest, sources, directory, expected }, check);
  }

  function openFiles(files) {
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
    setActive({ ...binding, kind: 'assembly', manifest: result.manifest });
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

  function insert(files, partId = null) {
    const position = ['x','y','z'].map(axis => $('dl-' + axis).valueAsNumber);
    run(async (state, check) => {
      requireExact(state);
      if (!position.every(Number.isFinite)) throw new Error(tr('請填入完整的 X、Y、Z 座標。', 'Enter X, Y and Z coordinates.'));
      if (partId) {
        const baseTransform = studioV5IdentityMatrix();
        baseTransform.splice(12, 3, ...position);
        const candidate = createStudioV5ComponentOccurrence(state.doc, {
          id: 'occurrence-' + crypto.randomUUID(), definition: { kind: 'part', partId }, baseTransform,
        });
        const label = tr('已新增共用實例。', 'Shared instance added.');
        await rebuild(signal => host.change(candidate, label, signal));
        return finish(label);
      }
      const [[fileName, bytes]] = await readFiles(files);
      check();
      const base = active?.kind === 'part' ? createAssembly(state.doc, active.fileId, active.fileName) : null;
      const result = attachPart(base?.document || state.doc, base?.manifest || draft || active?.manifest, bytes, fileName, position);
      await applyAssembly(result, state, check, tr('已插入零件。', 'Part inserted.'), bindingFor(result));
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
        <p>${tr('每種零件存一份，組合件共用來源。','One file per part, shared by its instances.')}</p></div>
        <button id="dl-close" type="button" aria-label="${tr('關閉','Close')}" title="Esc">×</button></header>
      <div class="dl-content">
        <div class="dl-open-row"><button id="dl-open">${tr('開啟分檔或 ZIP','Open files or ZIP')}</button>
          <button id="dl-folder-open" ${folder ? '' : 'hidden'}>${tr('開啟資料夾','Open folder')}</button>
          <button id="dl-snapshot">${tr('下載單檔備份','Download snapshot')} .mcad</button></div>
        <div id="dl-problem" ${pending ? '' : 'hidden'}><p id="dl-missing"></p><button id="dl-locate">${tr('尋找缺少的零件','Locate missing parts')}</button></div>
        <div id="dl-folder-list" ${folderView ? '' : 'hidden'}></div>
        <section class="dl-current"><div class="dl-current-name"><span>${kind}</span><strong id="dl-title"></strong></div>
          <p id="dl-location"></p><div class="dl-actions">
          <button id="dl-folder-save" class="dl-primary" ${folder ? '' : 'hidden'}>${active?.directory ? tr('儲存變更','Save changes') : tr('儲存至資料夾','Save to folder')}</button>
          <button id="dl-another" ${active?.directory ? '' : 'hidden'}>${tr('另存至新資料夾','Save to new folder')}</button>
          <button id="dl-portable">${assembly ? tr('下載分檔包 .zip','Download .zip') : tr('下載零件 .dpart','Download .dpart')}</button>
          <button id="dl-copy" ${!assembly && active?.kind === 'part' ? '' : 'hidden'}>${tr('下載獨立複本','Download independent copy')}</button>
          <button id="dl-create" ${assembly ? 'hidden' : ''}>${empty ? tr('選零件建立組合件','Start assembly from file') : tr('從此零件建立組合件','Make assembly from part')}</button>
          <button id="dl-return" ${nested ? '' : 'hidden'}>${tr('返回組合件','Return to assembly')}</button></div>
        </section>
        <div class="dl-insert"><strong>${tr('插入位置','Insert at')} <small>mm</small></strong>
          ${['x','y','z'].map(axis => `<label>${axis.toUpperCase()}<input type="number" step="any" value="0" id="dl-${axis}"></label>`).join('')}
          <button id="dl-add">${tr('插入零件檔','Insert part file')}</button></div>
        <section class="dl-library" ${assembly ? '' : 'hidden'}>
          <div class="dl-tools"><strong id="dl-count"></strong>
            <input id="dl-search" type="search" placeholder="${tr('找零件或檔名','Find part or file')}" aria-label="${tr('搜尋零件','Search parts')}">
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
    $('dl-location').textContent = active ? (active.directory ? active.directory.name + ' / ' : '') + active.fileName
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
    $('dl-open').onclick = () => choose('.dpart,.dasm,.zip', true, openFiles);
    $('dl-locate').onclick = () => choose('.dpart', true, locate);
    $('dl-folder-open').onclick = () => run(async (_, check) => {
      const directory = await selectDirectory('read');
      const names = await listFolder(directory);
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
    $('dl-add').onclick = () => choose('.dpart', false, files => insert(files));
    $('dl-refresh').onclick = () => active.directory ? refresh() : choose('.dpart', true, refresh);
    $('dl-relink').onclick = () => choose('.dpart', true, files => refresh(files, true));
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
      field.oninput = () => {
        const matches = names.filter(name => name.toLowerCase().includes(field.value.toLowerCase()));
        results.replaceChildren();
        for (const name of matches.slice(0, 80)) {
          const item = element('button', name);
          item.onclick = () => fromFolder(directory, name);
          results.append(item);
        }
        if (matches.length > 80) results.append(element('small', tr('請搜尋以縮小範圍。','Search to narrow the list.')));
      };
      field.oninput();
    }
    if (assembly) renderParts(state);
    if (!dialog.open) dialog.showModal();
    if (nested || !state.exact) {
      for (const control of dialog.querySelectorAll('.dl-current button:not(#dl-return),.dl-insert button,.dl-library button')) control.disabled = true;
      summary(nested ? tr('請先返回最上層組合件再儲存分檔。','Return to the top-level assembly before saving files.')
        : tr('完成精確重建後即可分檔。','Finish rebuilding the exact model to save linked files.'));
    }
  }

  function renderParts(state) {
    const counts = instanceCounts(state.doc);
    const links = new Map((draft || active?.manifest)?.links.map(link => [link.partId, link]));
    const rows = $('dl-rows');
    const parts = state.doc.partDefinitions;
    $('dl-count').textContent = tr('零件定義 ', 'Parts ') + parts.length;
    const input = $('dl-search');
    function list() {
      const query = input.value.toLowerCase().trim();
      rows.replaceChildren();
      const matches = parts.filter(p => !query || (p.name + ' ' + (links.get(p.id)?.fileName || '')).toLowerCase().includes(query));
      for (const part of matches.slice(0, 60)) {
        const row = element('div', null, 'dl-row');
        const text = element('div');
        const link = links.get(part.id);
        text.append(element('strong', part.name), element('small', link?.fileName || tr('內嵌零件','Embedded part')));
        row.append(text, element('span', '× ' + (counts.get(part.id) || 0)));
        const edit = element('button', tr('編輯','Edit'));
        edit.onclick = () => { dialog.close(); host.edit(part.id); };
        const duplicate = element('button', tr('再放一件','Place again'));
        const exportPart = element('button', tr('下載','Download'));
        const extract = () => {
          const file = split(state).parts.find(item => item.partId === part.id);
          return [file.fileName, file.bytes];
        };
        duplicate.onclick = () => insert(null, part.id);
        exportPart.onclick = () => run(async () => {
          download(...extract());
          summary(tr('已建立零件下載。','Part download created.'));
        });
        row.append(edit, duplicate, exportPart);
        rows.append(row);
      }
      if (!matches.length) rows.append(element('p', tr('找不到符合的零件。','No matching parts.')));
      if (matches.length > 60) rows.append(element('small', tr('顯示前 60 項，請搜尋零件名稱。','Showing 60 results. Search by part name.')));
      rows.scrollTop = 0;
    }
    input.oninput = list;
    list();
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
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 's') return;
    event.preventDefault();
    if (!document.querySelector('dialog[open]') && !event.repeat) save.click();
  });
  new MutationObserver(updateLauncher).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  updateLauncher();
  return {
    openFiles,
    saveActive,
    progress: text => { if (calculation) summary(text); },
    reset: () => setActive(null),
    isLinkedPart: () => active?.kind === 'part',
    createFromPart: settings => run((state, check) => convert(state, check, settings)),
  };
}
