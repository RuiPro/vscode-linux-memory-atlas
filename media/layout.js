/* Shared by the webview and Node tests. All address arithmetic stays in BigInt. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AtlasLayout = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const number = value => BigInt(value);
  const hex = value => '0x' + value.toString(16);
  const compare = (a, b) => number(a.start) < number(b.start) ? -1 : number(a.start) > number(b.start) ? 1 : 0;
  const contains = (range, address) => address !== undefined && address !== null &&
    number(range.start) <= number(address) && number(address) < number(range.end);
  const overlap = (a, b) => number(a.start) < number(b.end) && number(b.start) < number(a.end);
  const normalize = name => (name || '').replace(/ \(deleted\)$/, '');
  const definitions = {
    text: ['.text', '代码段', 'section'],
    rodata: ['.rodata', '只读数据段', 'section'],
    data: ['.data', '已初始化数据段', 'section'],
    bss: ['.bss', '零初始化数据段', 'section'],
    'main-other': ['其他 ELF 节 / 对齐空间', '程序其他区域', 'other'],
    heap: ['Heap', '堆', 'heap'],
    stack: ['Stack', '栈', 'stack'],
    mmap: ['mmap', '映射区', 'mapped'],
    system: ['系统提供的辅助映射', '系统辅助区', 'system'],
    gap: ['当前进程无映射', '未映射区域', 'gap']
  };
  function union(ranges) {
    const result = [];
    for (const range of [...ranges].sort(compare)) {
      const last = result[result.length - 1];
      if (last && number(range.start) <= number(last.end)) {
        if (number(range.end) > number(last.end)) last.end = range.end;
      } else result.push({ start: range.start, end: range.end });
    }
    return result;
  }
  function subtract(range, exclusions) {
    let cursor = number(range.start);
    const end = number(range.end), result = [];
    for (const other of union(exclusions)) {
      const low = number(other.start), high = number(other.end);
      if (high <= cursor || low >= end) continue;
      if (low > cursor) result.push({ start: hex(cursor), end: hex(low) });
      if (high > cursor) cursor = high;
      if (cursor >= end) break;
    }
    if (cursor < end) result.push({ start: hex(cursor), end: hex(end) });
    return result;
  }
  function formatBytes(bytes) {
    const value = number(bytes);
    if (value < 0n) throw new Error('区域大小不能为负数');
    const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB'];
    let unit = 1n, index = 0;
    while (index < units.length - 1 && value >= unit * 1024n) { unit *= 1024n; index++; }
    let scaled = (value * 100n + unit / 2n) / unit;
    if (scaled >= 102400n && index < units.length - 1) {
      unit *= 1024n; index++; scaled = (value * 100n + unit / 2n) / unit;
    }
    const whole = scaled / 100n;
    const fraction = (scaled % 100n).toString().padStart(2, '0').replace(/0+$/, '');
    return whole.toString() + (fraction ? '.' + fraction : '') + ' ' + units[index];
  }
  function buildOverview(snapshot) {
    // Old snapshots predate addressBits; those snapshots were all 64-bit Linux.
    const addressBits = snapshot.addressBits === undefined ? 64 : Number(snapshot.addressBits);
    if (!Number.isInteger(addressBits) || addressBits < 16 || addressBits > 64) throw new Error('无效的目标指针位宽');
    const limit = 1n << BigInt(addressBits);
    const maps = [...snapshot.maps].sort(compare);
    const sections = snapshot.sections || [];
    const executable = normalize(snapshot.executable);
    const main = sections.filter(s => normalize(s.module) === executable);
    const core = main.filter(s => ['.text', '.rodata', '.data', '.bss'].includes(s.name));
    const groups = [];
    let cursor = 0n;
    function add(categoryId, start, end, mapping) {
      if (start >= end) return;
      // Use live /proc permissions, never ELF names or a union of child flags.
      const perms = mapping && /^[r-][w-][x-][ps]$/.test(mapping.perms) ? mapping.perms : null;
      const readable = !mapping ? false : perms === null ? null : perms[0] === 'r';
      const writable = !mapping ? false : perms === null ? null : perms[1] === 'w';
      const noAccess = perms !== null && perms.slice(0, 3) === '---';
      const part = { start: hex(start), end: hex(end), mapping };
      const previous = groups[groups.length - 1];
      // Only adjacent members of the same category and exact permissions can share a row.
      // Never merge across a hole or an intervening region.
      if (previous && previous.categoryId === categoryId && previous.perms === perms && number(previous.end) === start) {
        previous.end = part.end;
        previous.parts.push(part);
        if (mapping && !previous.mappings.includes(mapping)) previous.mappings.push(mapping);
        return;
      }
      const [name, title, kind] = definitions[categoryId];
      groups.push({
        id: categoryId + ':' + part.start, categoryId, name, title, kind,
        start: part.start, end: part.end, perms, readable, writable, noAccess,
        parts: [part], mappings: mapping ? [mapping] : []
      });
    }
    for (const mapping of maps) {
      const start = number(mapping.start), end = number(mapping.end);
      if (start < cursor || end <= start || end > limit)
        throw new Error('进程映射重叠或超出目标地址位宽，无法构造连续视图。');
      if (cursor < start) add('gap', cursor, start);
      const mainMapping = normalize(mapping.path) === executable || main.some(s => overlap(s, mapping));
      let categoryId = mapping.path === '[heap]' ? 'heap' :
        /^\[stack(?::\d+)?\]$/.test(mapping.path) ? 'stack' :
        /^\[(?:vdso|vvar(?:_vclock)?|vsyscall)\]$/.test(mapping.path) ? 'system' :
        mainMapping ? 'main-other' : 'mmap';
      const candidates = core.filter(s => overlap(s, mapping));
      const cuts = new Set([start, end]);
      for (const section of candidates) {
        if (number(section.start) > start) cuts.add(number(section.start));
        if (number(section.end) < end) cuts.add(number(section.end));
      }
      const points = [...cuts].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
      for (let i = 0; i < points.length - 1; i++) {
        const section = candidates.find(s => contains(s, points[i]));
        add(section ? section.name.slice(1) : categoryId, points[i], points[i + 1], mapping);
      }
      cursor = end;
    }
    if (cursor < limit) add('gap', cursor, limit);
    for (const group of groups) {
      group.ranges = [{ start: group.start, end: group.end }];
      group.disjoint = false;
      group.bytes = (number(group.end) - number(group.start)).toString();
      // Clip tree entries to the parent. No child leaks into a neighboring row.
      const source = group.kind === 'section' ? core.filter(s => s.name === group.name) :
        group.categoryId === 'main-other' ? main.filter(s => !core.includes(s)) : sections;
      group.sections = source.filter(s => overlap(s, group)).map(s => ({
        ...s,
        start: hex(number(s.start) > number(group.start) ? number(s.start) : number(group.start)),
        end: hex(number(s.end) < number(group.end) ? number(s.end) : number(group.end)),
        originalStart: s.start, originalEnd: s.end
      }));
      if (group.kind === 'gap' && number(group.start) === 0n) group.name = '含 NULL 地址';
    }
    return { groups, addressBits, start: '0x0', end: hex(limit) };
  }
  function locate(overview, address) {
    if (address === undefined || address === null) return null;
    for (const group of overview.groups) {
      if (!contains(group, address)) continue;
      const part = group.parts.find(r => contains(r, address));
      return { group, range: part || group.ranges[0], mapping: part?.mapping };
    }
    return null;
  }
  return { buildOverview, locate, contains, overlap, union, subtract, formatBytes };
});
