'use strict';
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { enrich, extractResponse } = require('./model');

function activate(context) {
  let panel;
  let generation = 0;
  let timer;
  let queue = Promise.resolve();
  let last;
  let selectedExpression;
  let pinnedContext;
  const sessions = new Map();
  const waiting = new Map();
  const script = fs.readFileSync(path.join(context.extensionPath, 'collector.py'), 'utf8');
  const output = vscode.window.createOutputChannel('Memory Atlas');
  context.subscriptions.push(output);

  function post(message) { panel?.webview.postMessage(message); }
  function status(text, stale = true) { post({ type: 'status', text, stale }); }
  function invalidate(text) {
    generation++;
    clearTimeout(timer);
    last = undefined;
    status(text);
  }
  function schedule() {
    if (!panel) return;
    clearTimeout(timer);
    timer = setTimeout(() => refresh().catch(report), 180);
  }
  function report(error) {
    output.appendLine(String(error.stack || error));
    status(String(error.message || error));
  }
  function getSession() {
    const session = vscode.debug.activeDebugSession;
    if (!session || session.type !== 'cppdbg' || (session.configuration.MIMode && session.configuration.MIMode !== 'gdb')) {
      throw new Error('请启动 cppdbg / GDB 调试并停在断点。');
    }
    if (sessions.get(session.id)?.running === true) throw new Error('程序正在运行，请先暂停。');
    return session;
  }
  function show() {
    if (panel) { panel.reveal(vscode.ViewColumn.Beside, true); return; }
    panel = vscode.window.createWebviewPanel('memoryAtlas', 'Memory Atlas · 内存布局',
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      { enableScripts: true, retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')] });
    const nonce = crypto.randomBytes(18).toString('base64');
    const resource = file => panel.webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'media', file));
    panel.webview.html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${panel.webview.cspSource}; script-src 'nonce-${nonce}';">
      <meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${resource('view.css')}"></head>
      <body>
      <header>
        <div class="header-title"><h1>内存布局</h1><div class="header-meta"><span id="meta"></span><span id="status" role="status">请停在断点</span></div></div>
        <div class="region-filters" role="group" aria-label="区段筛选">
          <label><input id="show-unmapped" type="checkbox" checked>查看未映射区域</label>
          <label><input id="show-unreadable" type="checkbox" checked>查看不可读</label>
          <label><input id="show-unwritable" type="checkbox" checked>查看不可写</label>
        </div>
        <button id="refresh">刷新</button>
      </header>
      <div id="viewport">
        <main id="content" tabindex="0" aria-label="内存布局内容">
          <div id="board">
            <aside class="inspector">
              <div id="details"></div>
              <form id="search"><input id="expression" placeholder="变量表达式" aria-label="变量表达式"><button>定位</button></form>
              <div class="variables-title">当前栈帧变量</div><div id="locals"></div>
            </aside>
            <section class="diagram" aria-label="内存段总览">
              <div class="axis"><span>低地址 0x0 ↓</span><span>大小 · 起始 / 结束地址</span></div>
              <div id="map"></div>
              <p id="empty-map" class="muted" hidden>没有符合当前筛选条件的区段。</p>
              <div class="axis bottom"><span id="address-limit">地址上界</span><span>点击段名展开子区段</span></div>
            </section>
          </div>
          <footer><div class="legend"><span class="storage">● 变量自身</span><span class="target">● 指针目标</span><span>R 可读 · W 可写；亮色允许，灰色划线不允许，虚线未知</span></div>范围 [起, 止)，不含结束地址。大小按 1024 换算；未映射表示未出现在当前进程映射表中。各区高度示意。</footer>
        </main>
        <svg id="connections" aria-hidden="true">
          <path id="storage-connector" class="connector storage"></path>
          <path id="target-connector" class="connector target"></path>
        </svg>
      </div>
      <script nonce="${nonce}" src="${resource('layout.js')}"></script>
      <script nonce="${nonce}" src="${resource('view.js')}"></script></body></html>`;
    panel.onDidDispose(() => { panel = undefined; invalidate('视图已关闭'); });
    panel.webview.onDidReceiveMessage(message => {
      if (message.type === 'ready' || message.type === 'refresh') refresh().catch(report);
      if (message.type === 'select' && typeof message.expression === 'string' &&
          last?.variables.some(v => v.expression === message.expression)) {
        selectedExpression = message.expression;
      }
      if (message.type === 'locate' && typeof message.expression === 'string' && message.expression.length <= 2048) {
        selectedExpression = message.expression.trim();
        refresh().catch(report);
      }
    }, undefined, context.subscriptions);
  }

  async function frameFor(session) {
    const active = vscode.debug.activeStackItem;
    if (active?.session.id === session.id && typeof active.frameId === 'number') return active.frameId;
    const threadId = active?.session.id === session.id ? active.threadId : sessions.get(session.id)?.threadId;
    if (threadId === undefined) throw new Error('请在调用堆栈中选择一个暂停的栈帧。');
    const trace = await session.customRequest('stackTrace', { threadId, startFrame: 0, levels: 1 });
    if (!trace.stackFrames?.length) throw new Error('当前没有可用栈帧。');
    return trace.stackFrames[0].id;
  }
  async function registerAddress(session, frameId, register) {
    const response = await session.customRequest('evaluate', {
      expression: `(void*)$${register}`, frameId, context: 'watch'
    });
    const address = response.result?.match(/0x[0-9a-f]+/i)?.[0];
    if (!address) throw new Error(`无法读取当前栈帧的 ${register}。`);
    return address;
  }
  async function collect(session, frameId, request) {
    const marker = '__MEMORY_ATLAS_' + crypto.randomBytes(12).toString('hex') + '__';
    const source = 'ATLAS_REQUEST = ' + JSON.stringify(request) + '\nATLAS_MARKER = ' + JSON.stringify(marker) + '\n' + script;
    const encoded = Buffer.from(source).toString('base64');
    const entry = { marker, text: '' };
    waiting.set(session.id, entry);
    try {
      const response = await session.customRequest('evaluate', {
        expression: `-exec python exec(__import__('base64').b64decode('${encoded}'))`,
        context: 'repl', frameId
      });
      // cppdbg versions differ: CLI output may be in result or DAP output events.
      const result = extractResponse(String(response.result || ''), marker) || extractResponse(entry.text, marker);
      if (!result) throw new Error('未收到 GDB Python 数据。请确认 GDB 支持 Python；详情见调试控制台。');
      if (result.error) throw new Error(result.error);
      return result;
    } finally { waiting.delete(session.id); }
  }
  async function refresh() {
    const token = ++generation;
    // Serialize GDB commands. A later refresh invalidates earlier results.
    queue = queue.catch(() => {}).then(async () => {
      if (token !== generation || !panel) return;
      const session = getSession();
      const sessionId = session.id;
      status('正在读取实际映射和变量地址…');
      const frameId = await frameFor(session);
      const contextKey = sessionId + ':' + frameId;
      if (pinnedContext && pinnedContext !== contextKey) selectedExpression = undefined;
      pinnedContext = contextKey;
      const isCurrent = () => token === generation && vscode.debug.activeDebugSession?.id === sessionId && !!panel;
      const scopes = await session.customRequest('scopes', { frameId });
      const queries = [];
      let omitted = false;
      for (const scope of scopes.scopes || []) {
        if (scope.expensive || scope.presentationHint === 'registers' || /register/i.test(scope.name)) continue;
        const response = await session.customRequest('variables', { variablesReference: scope.variablesReference });
        for (const v of response.variables || []) {
          const expression = v.evaluateName;
          if (!expression || queries.some(q => q.expression === expression)) continue;
          if (queries.length >= 100) { omitted = true; break; }
          queries.push({ name: v.name, expression, value: String(v.value || '').slice(0, 512) });
        }
      }
      const selected = selectedExpression;
      if (selected && !queries.some(q => q.expression === selected)) queries.push({ name: selected, expression: selected, value: '' });
      if (!isCurrent()) return;
      const pc = await registerAddress(session, frameId, 'pc');
      const sp = await registerAddress(session, frameId, 'sp');
      if (!isCurrent()) return;
      const snapshot = enrich(await collect(session, frameId, { pc, sp, queries }));
      if (!isCurrent()) return;
      if (omitted) snapshot.warnings.push('自动展示最多 100 个变量；其他变量可通过定位按钮单独查询。');
      last = { ...snapshot, selected, capturedAt: new Date().toLocaleTimeString(), sessionName: session.name };
      post({ type: 'snapshot', snapshot: last });
    });
    return queue;
  }

  async function locate(argument) {
    try {
      const session = getSession();
      if (argument?.sessionId && argument.sessionId !== session.id) throw new Error('变量不属于当前调试会话，请先切换到该会话。');
      const variable = argument?.variable;
      let expression = variable?.evaluateName;
      if (!expression) expression = await vscode.window.showInputBox({
        prompt: '输入当前栈帧中的变量表达式（不执行函数调用）', value: variable?.name || ''
      });
      if (!expression?.trim()) return;
      selectedExpression = expression.trim();
      pinnedContext = session.id + ':' + await frameFor(session);
      show();
      await refresh();
    } catch (error) { report(error); vscode.window.showErrorMessage('Memory Atlas: ' + error.message); }
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('memoryAtlas.open', () => { show(); refresh().catch(report); }),
    vscode.commands.registerCommand('memoryAtlas.locate', locate),
    vscode.commands.registerCommand('memoryAtlas.locateMenu', locate),
    vscode.debug.registerDebugAdapterTrackerFactory('cppdbg', {
      createDebugAdapterTracker(session) {
        sessions.set(session.id, { running: true });
        return {
          onDidSendMessage(message) {
            if (message.type !== 'event') return;
            if (message.event === 'output') {
              const entry = waiting.get(session.id);
              if (entry) {
                entry.text += message.body?.output || '';
              }
            }
            if (message.event === 'stopped') {
              sessions.set(session.id, { running: false, threadId: message.body?.threadId });
              if (vscode.debug.activeDebugSession?.id === session.id) {
                invalidate('程序已暂停，正在更新…'); schedule();
              }
            }
            if (message.event === 'continued') {
              sessions.set(session.id, { running: true });
              if (vscode.debug.activeDebugSession?.id === session.id) invalidate('程序运行中 · 下图为旧快照，暂停后更新');
            }
            if (message.event === 'terminated' || message.event === 'exited') {
              sessions.delete(session.id);
              if (vscode.debug.activeDebugSession?.id === session.id) invalidate('进程已结束 · 下图为历史快照');
            }
          }
        };
      }
    }),
    vscode.debug.onDidChangeActiveStackItem(() => { invalidate('栈帧已变化，正在更新…'); schedule(); }),
    vscode.debug.onDidChangeActiveDebugSession(() => {
      selectedExpression = undefined; pinnedContext = undefined;
      invalidate('调试会话已变化，请暂停后刷新。'); schedule();
    }),
    vscode.debug.onDidTerminateDebugSession(session => {
      sessions.delete(session.id);
      if (pinnedContext?.startsWith(session.id + ':')) invalidate('调试已结束 · 下图为历史快照');
    }),
    { dispose() { clearTimeout(timer); generation++; panel?.dispose(); waiting.clear(); } }
  );
}

module.exports = { activate, deactivate() {} };
