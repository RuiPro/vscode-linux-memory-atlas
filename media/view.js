'use strict';
const vscode = acquireVsCodeApi();
const { buildOverview, locate: findAddress, contains, overlap, formatBytes } = AtlasLayout;
let snapshot, overview, selected, selectedExpression;
const openNodes = new Set();
const $ = id => document.getElementById(id);
const regionFilters = {
  unmapped: $('show-unmapped'),
  unreadable: $('show-unreadable'),
  unwritable: $('show-unwritable')
};
const make = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const address = value => '0x' + BigInt(value).toString(16).padStart(Math.ceil((snapshot?.addressBits || 64) / 4), '0');
const nameOf = group => group.kind === 'section' ? group.name : group.title;
const basename = p => p ? p.split('/').pop() : '匿名映射';
const size = formatBytes;
function rangeText(range) { return '[' + address(range.start) + ', ' + address(range.end) + ')'; }
function detailsNode(key, summary) {
  const node = make('details');
  node.dataset.key = key;
  node.open = openNodes.has(key);
  node.append(summary);
  node.addEventListener('toggle', () => {
    if (node.open) openNodes.add(key); else openNodes.delete(key);
    requestAnimationFrame(drawConnections);
  });
  return node;
}
function labelFor(value) {
  if (value !== undefined && value !== null && BigInt(value) === 0n) return 'NULL · 未映射';
  const location = findAddress(overview, value);
  return location ? nameOf(location.group) :
    value !== undefined && value !== null && BigInt(value) === 0n ? 'NULL · 未映射' : '未映射';
}
function choose(expression) {
  if (!snapshot || document.body.classList.contains('stale')) return;
  selectedExpression = expression;
  snapshot.selected = expression;
  $('expression').value = expression;
  vscode.postMessage({ type: 'select', expression });
  render();
}
function renderInspector() {
  const root = $('details');
  root.replaceChildren();
  if (!selected) {
    root.append(make('div', '选择一个变量', 'empty-title'), make('p', '点击下方变量，或原生变量列表旁的定位按钮。', 'muted'));
    return;
  }
  root.append(make('small', '当前变量', 'eyebrow'), make('h2', selected.name));
  root.append(make('div', selected.type || '', 'variable-type'));
  const value = make('div', undefined, 'value-line');
  value.append(make('span', '值'), make('code', selected.value || selected.target || '—'));
  root.append(value);
  function card(kind, label, value, error) {
    const node = make('div', undefined, 'address-card ' + kind);
    node.id = kind + '-source';
    node.append(make('small', label));
    if (value !== undefined && value !== null) {
      node.append(make('strong', labelFor(value)), make('code', address(value)));
      node.title = selected.expression + '\n' + address(value);
    } else node.append(make('span', error || '无可用地址', 'muted'));
    root.append(node);
  }
  card('storage', '变量自身 · &' + selected.expression, selected.address, selected.error || selected.addressError);
  if (selected.target !== undefined) card('target', '指针指向 · ' + selected.expression, selected.target, selected.targetError);
  if (selected.note) root.append(make('p', selected.note, 'muted'));
}
function renderVariables() {
  const root = $('locals'); root.replaceChildren();
  for (const variable of snapshot.variables) {
    const button = make('button', undefined, 'variable' + (variable === selected ? ' active' : ''));
    button.append(make('span', variable.name), make('small', variable.address ? labelFor(variable.address) : '无地址'));
    button.title = variable.value || variable.type || variable.expression;
    button.addEventListener('click', () => choose(variable.expression));
    root.append(button);
  }
}
function permissionTags(group) {
  const tags = make('span', undefined, 'permission-tags');
  for (const [letter, allowed, action] of [['R', group.readable, '读'], ['W', group.writable, '写']]) {
    const state = allowed === null ? 'unknown' : allowed ? 'allowed' : 'denied';
    const tag = make('span', letter, 'permission-tag ' + state);
    tag.dataset.permission = letter;
    const meaning = allowed === null ? (letter === 'R' ? '读取' : '写入') + '权限未知' : (allowed ? '可' : '不可') + action;
    const reason = group.kind === 'gap' ? '当前进程未映射' :
      group.perms ? '进程映射权限 ' + group.perms : '未取得进程映射权限';
    tag.title = letter + '：' + meaning + ' · ' + reason;
    tag.setAttribute('role', 'img');
    tag.setAttribute('aria-label', tag.title);
    tags.append(tag);
  }
  return tags;
}
function regionName(name, group) {
  const label = make('span', undefined, 'region-name');
  label.append(make('b', name), permissionTags(group));
  return label;
}
function sectionLeaf(section, group) {
  const row = make('div', undefined, 'tree-leaf');
  row.append(regionName(section.name, group), make('code', rangeText(section)),
    make('small', size(BigInt(section.end) - BigInt(section.start)), 'tree-size'));
  row.title = '当前区域内的节范围；完整节 ' + rangeText({
    start: section.originalStart || section.start, end: section.originalEnd || section.end
  });
  if (selected && contains(section, selected.address)) row.classList.add('storage');
  if (selected && contains(section, selected.target)) row.classList.add('target');
  return row;
}
function mappingNode(group, mapping, key) {
  const range = {
    start: BigInt(mapping.start) < BigInt(group.start) ? group.start : mapping.start,
    end: BigInt(mapping.end) > BigInt(group.end) ? group.end : mapping.end
  };
  const summary = make('summary', undefined, 'tree-summary');
  summary.append(make('code', rangeText(range)), make('small', mapping.perms),
    make('small', size(BigInt(range.end) - BigInt(range.start)), 'tree-size'));
  const node = detailsNode(key, summary);
  const children = make('div', undefined, 'tree-children');
  const sections = group.sections.filter(s => overlap(s, range));
  if (sections.length) for (const section of sections) children.append(sectionLeaf({
    ...section,
    start: BigInt(section.start) < BigInt(range.start) ? range.start : section.start,
    end: BigInt(section.end) > BigInt(range.end) ? range.end : section.end
  }, group));
  else children.append(make('div', '没有可用的 ELF 节信息', 'muted tree-leaf'));
  node.append(children);
  return node;
}
function renderTree(group) {
  const tree = make('div', undefined, 'region-tree');
  if (group.kind === 'section') {
    for (const section of group.sections) tree.append(sectionLeaf(section, group));
    const info = make('div', '大小 ' + size(group.bytes), 'muted tree-leaf');
    tree.append(info);
    return tree;
  }
  if (group.categoryId === 'main-other') {
    for (const section of group.sections) tree.append(sectionLeaf(section, group));
    const raw = detailsNode(group.id + ':ranges', make('summary', '其他实际区间（含对齐空间）'));
    const children = make('div', undefined, 'tree-children');
    for (const range of group.ranges) children.append(make('code', rangeText(range), 'tree-leaf'));
    raw.append(children); tree.append(raw);
    return tree;
  }
  if (group.kind === 'heap' || group.kind === 'stack') {
    for (const mapping of group.mappings) tree.append(mappingNode(group, mapping, group.id + ':' + mapping.start));
    return tree;
  }
  const modules = new Map();
  for (const mapping of group.mappings) {
    const module = mapping.path || '匿名映射';
    if (!modules.has(module)) modules.set(module, []);
    modules.get(module).push(mapping);
  }
  for (const [module, mappings] of modules) {
    const summary = make('summary', undefined, 'tree-summary');
    summary.append(regionName(basename(module), group), make('small', mappings.length + ' 个映射'));
    summary.title = module;
    const node = detailsNode(group.id + ':' + module, summary);
    const children = make('div', undefined, 'tree-children');
    for (const mapping of mappings) children.append(mappingNode(group, mapping, group.id + ':' + module + ':' + mapping.start));
    node.append(children); tree.append(node);
  }
  return tree;
}
function marker(kind, value, group) {
  const located = findAddress(overview, value);
  if (!located || located.group !== group) return null;
  const row = make('div', undefined, 'position ' + kind);
  row.id = kind + '-destination';
  const dot = make('span', '●', 'position-dot');
  const label = kind === 'storage' ? '&' + selected.expression : selected.expression + ' →';
  row.append(dot, make('b', label), make('code', address(value)));
  row.title = '实际地址 ' + address(value) + '\n所在区间 ' + rangeText(located.range) +
    '\n距该区间起点 +' + (BigInt(value) - BigInt(located.range.start)).toString() + ' 字节';
  return row;
}
function regionNode(group) {
  const summary = make(group.kind === 'gap' ? 'div' : 'summary', undefined, 'segment-heading');
  const label = make('div', undefined, 'segment-label');
  label.append(regionName(nameOf(group), group));
  label.append(make('span', group.kind === 'section' ? group.title : group.name, 'segment-subtitle'));
  const bounds = make('div', undefined, 'bounds');
  bounds.append(make('code', address(group.start)), make('code', address(group.end)));
  bounds.title = rangeText(group);
  const spanSize = make('strong', size(group.bytes), 'region-size');
  spanSize.title = BigInt(group.bytes).toLocaleString() + ' B（地址跨度；每级单位按 1024 换算）';
  summary.append(label, spanSize, bounds);
  const groupNode = group.kind === 'gap' ? make('div') : detailsNode('region:' + group.id, summary);
  if (group.kind === 'gap') groupNode.append(summary);
  groupNode.className = 'segment ' + group.kind;
  groupNode.dataset.group = group.categoryId;
  const wrapper = make('div', undefined, 'segment-wrapper');
  wrapper.dataset.group = group.categoryId;
  wrapper.dataset.start = group.start;
  wrapper.dataset.end = group.end;
  wrapper.dataset.bytes = group.bytes;
  wrapper.dataset.permissions = group.perms || (group.kind === 'gap' ? 'unmapped' : 'unknown');
  if (group.kind === 'gap') {
    wrapper.classList.add('unmapped');
    wrapper.title = '未出现在当前进程映射表中；可能包含架构空洞或非用户地址。';
  }
  if (group.noAccess) {
    wrapper.classList.add('no-access');
    label.append(make('small', '不可访问 · 已映射', 'access-badge'));
  }
  wrapper.append(groupNode);
  // Position markers remain visible while the child tree is collapsed.
  const pins = make('div', undefined, 'positions');
  if (selected) {
    for (const [kind, value] of [['storage', selected.address], ['target', selected.target]]) {
      const pin = marker(kind, value, group);
      if (pin) { pins.append(pin); wrapper.classList.add(kind + '-hit'); }
    }
  }
  if (pins.childElementCount) wrapper.append(pins);
  // Details render lazily; opening mmap does not open any library or subsection.
  const content = make('div', undefined, 'tree-slot');
  groupNode.append(content);
  const hydrate = () => { if (groupNode.open && !content.childElementCount) content.append(renderTree(group)); };
  hydrate(); groupNode.addEventListener('toggle', hydrate);
  return wrapper;
}
function updateRegionVisibility() {
  if (!overview) return;
  const { unmapped, unreadable, unwritable } = regionFilters;
  const map = $('map');
  let anyVisible = false;
  for (const [index, group] of overview.groups.entries()) {
    const visible = group.kind === 'gap' ? unmapped.checked :
      (unreadable.checked || group.readable !== false) &&
      (unwritable.checked || group.writable !== false);
    map.children[index].hidden = !visible;
    anyVisible ||= visible;
  }
  map.hidden = !anyVisible;
  $('empty-map').hidden = anyVisible;
  drawConnections();
}
function render() {
  if (!snapshot) return;
  try { overview = buildOverview(snapshot); }
  catch (error) {
    $('status').textContent = error.message;
    document.body.classList.add('stale');
    return;
  }
  selected = snapshot.variables.find(v => v.expression === selectedExpression);
  renderInspector(); renderVariables();
  const regions = document.createDocumentFragment();
  for (const group of overview.groups) regions.append(regionNode(group));
  $('map').replaceChildren(regions);
  $('address-limit').textContent = '地址上界（不含） 2^' + overview.addressBits;
  updateRegionVisibility();
}
function connectionPath(kind, box) {
  const source = $(kind + '-source');
  const destination = $(kind + '-destination');
  if (!source || !destination || destination.closest('[hidden]')) return '';

  const s = source.getBoundingClientRect();
  const t = destination.querySelector('.position-dot').getBoundingClientRect();
  const start = { x: s.right - box.left + 2, y: (s.top + s.bottom) / 2 - box.top };
  const end = { x: t.left - box.left + 4, y: (t.top + t.bottom) / 2 - box.top };
  let stem;
  if (start.x < end.x - 15) {
    const bend = start.x + (kind === 'storage' ? .4 : .68) * (end.x - start.x);
    stem = `M ${start.x} ${start.y} H ${bend} V ${end.y} H ${end.x}`;
  } else {
    const gutter = kind === 'storage' ? 2 : 7;
    stem = `M ${s.left - box.left} ${start.y} H ${gutter} V ${end.y} H ${end.x}`;
  }
  const arrow = `M ${end.x - 6} ${end.y - 4} L ${end.x} ${end.y} L ${end.x - 6} ${end.y + 4}`;
  return stem + ' ' + arrow;
}
function drawConnections() {
  // The overlay stays in the viewport while the address rows scroll underneath.
  const box = $('connections').getBoundingClientRect();
  const storage = connectionPath('storage', box);
  const target = connectionPath('target', box);
  $('storage-connector').setAttribute('d', storage);
  $('target-connector').setAttribute('d', target);
}
$('refresh').addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));
for (const checkbox of Object.values(regionFilters)) checkbox.addEventListener('change', updateRegionVisibility);
$('search').addEventListener('submit', event => {
  event.preventDefault();
  const expression = $('expression').value.trim();
  if (expression) vscode.postMessage({ type: 'locate', expression });
});
const geometryObserver = new ResizeObserver(drawConnections);
for (const node of [$('viewport'), $('board'), document.querySelector('.inspector')]) geometryObserver.observe(node);
$('content').addEventListener('scroll', drawConnections, { passive: true });
window.addEventListener('message', event => {
  const message = event.data;
  if (message.type === 'status') {
    $('status').textContent = message.text;
    document.body.classList.toggle('stale', !!message.stale);
  }
  if (message.type === 'snapshot') {
    snapshot = message.snapshot;
    selectedExpression = snapshot.selected || selectedExpression;
    if (!snapshot.variables.some(v => v.expression === selectedExpression))
      selectedExpression = snapshot.variables.find(v => v.address)?.expression;
    document.body.classList.remove('stale');
    $('status').textContent = snapshot.warnings.length ? snapshot.warnings.join(' · ') : '已暂停';
    $('meta').textContent = 'PID ' + snapshot.pid + ' · ' + (snapshot.frame?.name || '当前栈帧');
    $('expression').value = selectedExpression || '';
    render();
  }
});
vscode.postMessage({ type: 'ready' });
