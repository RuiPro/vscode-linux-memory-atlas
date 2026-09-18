'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {buildOverview,locate,subtract,formatBytes}=require('../media/layout');
const fixture=require('./fixtures/cpp-demo.json');
test('full 64-bit diagram partitions every address without overlap or omitted holes',()=>{
 const o=buildOverview(fixture);
 assert.equal(o.start,'0x0'); assert.equal(BigInt(o.end),1n<<64n);
 assert.equal(o.groups[0].start,o.start);
 assert.equal(o.groups.at(-1).end,o.end);
 let total=0n;
 o.groups.forEach((g,i)=>{
   assert.ok(BigInt(g.end)>BigInt(g.start));
   assert.equal(BigInt(g.bytes),BigInt(g.end)-BigInt(g.start));
   if(i) assert.equal(BigInt(o.groups[i-1].end),BigInt(g.start));
   total+=BigInt(g.bytes);
 });
 assert.equal(total,1n<<64n);
 assert.ok(o.groups.some(g=>g.categoryId==='main-other'));
 assert.ok(o.groups.some(g=>g.categoryId==='system'));
 assert.ok(o.groups.some(g=>g.categoryId==='gap'));
 assert.equal(o.secondary,undefined,'no hidden bucket outside the diagram');
});
test('main ELF sections retain exact runtime boundaries',()=>{
 const o=buildOverview(fixture),g=o.groups.find(g=>g.categoryId==='text');
 assert.equal(g.start,'0x555555555080'); assert.equal(g.end,'0x5555555552b9');
 assert.equal(locate(o,'0x7ffff7a34100').group.categoryId,'mmap');
 assert.equal(locate(o,'0x555555555080').group.categoryId,'text');
});
test('mapped rows split at holes and system areas instead of bridging them',()=>{
 const o=buildOverview(fixture);
 assert.equal(locate(o,'0x7ffff7e70000').group.categoryId,'gap');
 assert.equal(locate(o,'0x7ffff7f80000').group.categoryId,'mmap');
 assert.equal(locate(o,'0x7ffff7fc2000').group.categoryId,'system');
 assert.ok(o.groups.filter(g=>g.categoryId==='mmap').length>1);
 assert.ok(o.groups.filter(g=>g.categoryId==='system').length>1);
});
test('pointer object and pointee stay separate while boundary addresses become visible gaps',()=>{
 const o=buildOverview(fixture),ptr=fixture.variables[1];
 assert.equal(locate(o,ptr.address).group.categoryId,'stack');
 assert.equal(locate(o,ptr.target).group.categoryId,'heap');
 assert.equal(locate(o,'0x55555557a000').group.categoryId,'gap');
});
test('anonymous executable BSS continuation stays BSS and child sections are clipped to parent',()=>{
 const f={executable:'/test',maps:[
 {start:'0x1000',end:'0x2000',path:'/test',perms:'rw-p'},
 {start:'0x2000',end:'0x4000',path:'',perms:'rw-p'}
 ],sections:[{start:'0x1800',end:'0x3800',name:'.bss',module:'/test'}]};
 const o=buildOverview(f);
 assert.equal(locate(o,'0x2800').group.categoryId,'bss');
 assert.equal(locate(o,'0x3800').group.categoryId,'main-other');
 for(const g of buildOverview(fixture).groups)
   for(const s of g.sections){
     assert.ok(BigInt(s.start)>=BigInt(g.start)); assert.ok(BigInt(s.end)<=BigInt(g.end));
   }
});
test('NULL, 32-bit ceiling and final 64-bit address remain representable',()=>{
 const o=buildOverview(fixture);
 assert.equal(locate(o,'0x0').group.categoryId,'gap');
 assert.equal(locate(o,'0xffffffffff600fff').group.categoryId,'system');
 assert.equal(locate(o,'0xffffffffff601000').group.categoryId,'gap');
 assert.equal(locate(o,'0xffffffffffffffff').group.categoryId,'gap');
 assert.equal(locate(o,'0x10000000000000000'),null);
 const small=buildOverview({addressBits:32,executable:'/test',maps:[],sections:[]});
 assert.equal(small.groups.length,1); assert.equal(small.end,'0x100000000');
 assert.equal(small.groups[0].bytes,'4294967296');
});
test('no-access mapping is retained and distinguished from truly absent mapping',()=>{
 const o=buildOverview({executable:'/test',sections:[],maps:[
 {start:'0x1000',end:'0x2000',path:'',perms:'rw-p'},
 {start:'0x2000',end:'0x3000',path:'',perms:'---p'},
 {start:'0x3000',end:'0x4000',path:'',perms:'r--p'}
 ]});
 const middle=locate(o,'0x2000').group;
 assert.equal(middle.categoryId,'mmap'); assert.equal(middle.noAccess,true);
 assert.equal(middle.bytes,'4096');
 assert.equal(locate(o,'0x1000').group.noAccess,false);
 assert.equal(locate(o,'0x4000').group.categoryId,'gap');
});
test('readable units span B through EB with integer-safe rounding',()=>{
 for(const [bytes,result] of [
 [0n,'0 B'],[17n,'17 B'],[1024n,'1 KB'],[1536n,'1.5 KB'],
 [1n<<20n,'1 MB'],[1n<<30n,'1 GB'],[1n<<40n,'1 TB'],
 [1n<<50n,'1 PB'],[1n<<60n,'1 EB'],[1n<<64n,'16 EB'],
 [(1n<<20n)-1n,'1 MB']
 ]) assert.equal(formatBytes(bytes),result);
 assert.throws(()=>formatBytes(-1),/负数/);
});
test('overlapping and impossible map inputs cannot produce a misleading partition',()=>{
 assert.throws(()=>buildOverview({addressBits:32,sections:[],maps:[
 {start:'0x100000000',end:'0x100001000',path:''}
 ]}),/位宽/);
 assert.throws(()=>buildOverview({sections:[],maps:[
 {start:'0x1000',end:'0x3000',path:''},{start:'0x2000',end:'0x4000',path:''}
 ]}),/重叠/);
});
test('range subtraction keeps endpoints exact',()=>{
 assert.deepEqual(subtract({start:'0x1000',end:'0x2000'},[
 {start:'0x1100',end:'0x1300'},{start:'0x1200',end:'0x1500'},{start:'0x1800',end:'0x2001'}
 ]),[{start:'0x1000',end:'0x1100'},{start:'0x1500',end:'0x1800'}]);
});


test('adjacent mappings merge only when their complete permissions match',()=>{
 const maps=['r--p','r--p','r-xp','rw-p','rw-s'].map((perms,i)=>({
   start:'0x'+((i+1)*4096).toString(16),end:'0x'+((i+2)*4096).toString(16),path:'',perms
 }));
 const o=buildOverview({executable:'/test',sections:[],maps});
 const regions=o.groups.filter(g=>g.categoryId==='mmap');
 assert.deepEqual(regions.map(g=>g.perms),['r--p','r-xp','rw-p','rw-s']);
 assert.equal(regions[0].start,'0x1000'); assert.equal(regions[0].end,'0x3000');
 assert.equal(regions[0].mappings.length,2);
 assert.equal(regions[1].readable,true); assert.equal(regions[1].writable,false);
 assert.equal(regions[2].readable,true); assert.equal(regions[2].writable,true);
});
test('read and write tags distinguish absent, PROT_NONE, execute-only and unknown permissions',()=>{
 const cases=[['r--p',true,false,false],['-w-p',false,true,false],['--xp',false,false,false],
 ['---p',false,false,true],[undefined,null,null,false],['invalid',null,null,false]];
 for(const [perms,readable,writable,noAccess] of cases){
   const o=buildOverview({executable:'/test',sections:[],maps:[{start:'0x1000',end:'0x2000',path:'',perms}]});
   const g=locate(o,'0x1000').group;
   assert.equal(g.readable,readable); assert.equal(g.writable,writable); assert.equal(g.noAccess,noAccess);
   const gap=locate(o,'0x2000').group;
   assert.equal(gap.readable,false); assert.equal(gap.writable,false); assert.equal(gap.noAccess,false);
 }
});
test('section names never override runtime permissions and sections split at permission boundaries',()=>{
 const o=buildOverview({executable:'/test',maps:[
   {start:'0x1000',end:'0x2000',path:'/test',perms:'r--p'},
   {start:'0x2000',end:'0x3000',path:'/test',perms:'rw-p'}
 ],sections:[{start:'0x1800',end:'0x2800',name:'.data',module:'/test'}]});
 const sections=o.groups.filter(g=>g.categoryId==='data');
 assert.equal(sections.length,2);
 assert.equal(sections[0].writable,false); assert.equal(sections[1].writable,true);
 assert.equal(sections[0].end,sections[1].start);
 for(const g of sections) for(const s of g.sections){
   assert.ok(BigInt(s.start)>=BigInt(g.start)); assert.ok(BigInt(s.end)<=BigInt(g.end));
 }
});
test('each displayed region has uniform live mapping permissions',()=>{
 for(const g of buildOverview(fixture).groups){
   if(g.kind==='gap') { assert.equal(g.readable,false); assert.equal(g.writable,false); continue; }
   for(const m of g.mappings){
     assert.equal(g.perms,m.perms);
     assert.equal(g.readable,m.perms[0]==='r'); assert.equal(g.writable,m.perms[1]==='w');
   }
 }
});
