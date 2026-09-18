'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { classify, enrich, extractResponse } = require('../model');
const maps = [
  { start: '0x555555560000', end: '0x555555562000', path: '[heap]', perms: 'rw-p' },
  { start: '0x7fffffffd000', end: '0x800000000000', path: '[stack]', perms: 'rw-p' },
  { start: '0xffffffffff600000', end: '0xffffffffff601000', path: '[vsyscall]', perms: '--xp' },
  { start: '0x555555554000', end: '0x555555555000', path: '/tmp/demo', perms: 'r--p' },
  { start: '0x700000000000', end: '0x700000001000', path: '', perms: 'rw-p' }
];
const sections = [{ start: '0x555555554100', end: '0x555555554140', name: '.rodata', module: '/tmp/demo' }];
test('exact half-open bounds above JavaScript safe integer limit', () => {
  assert.equal(classify({ maps, sections }, '0xffffffffff600fff').label, '[vsyscall]');
  assert.equal(classify({ maps, sections }, '0xffffffffff601000').label, '未映射');
});
test('ELF section and containing mapping are both retained', () => {
  const found = classify({ maps, sections }, '0x555555554100');
  assert.equal(found.label, '.rodata'); assert.equal(found.mapping.path, '/tmp/demo');
  assert.equal(classify({ maps, sections }, '0x555555554140').label, '/tmp/demo');
});
test('pointer storage and target are classified independently', () => {
  const data = enrich({ maps: [...maps], sections: [...sections], variables: [
    { address: '0x7fffffffe888', target: '0x555555560100' }
  ] });
  assert.match(data.variables[0].location.label, /Stack/);
  assert.match(data.variables[0].targetLocation.label, /Heap/);
});
test('NULL, unavailable, and anonymous addresses are not invented as heap', () => {
  assert.equal(classify({ maps, sections }, '0x0').label, 'NULL · 未映射');
  assert.equal(classify({ maps, sections }, undefined), null);
  assert.match(classify({ maps, sections }, '0x700000000010').label, /用途未确定/);
});
test('framed response tolerates surrounding GDB output and rejects incomplete data', () => {
  assert.deepEqual(extractResponse('log\n__X__{"pid":42}__X__\n', '__X__'), { pid: 42 });
  assert.equal(extractResponse('__X__{"pid":42}', '__X__'), undefined);
});
