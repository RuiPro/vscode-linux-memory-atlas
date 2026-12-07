# 扩展开发、测试与发布

## 源码结构

```text
.vscode/launch.json          F5 启动扩展开发宿主
extension.js                VS Code 命令、DAP 通信、暂停与栈帧事件
collector.py                在 GDB 内运行的映射与变量采集器
model.js                    数据整理与地址分类
media/layout.js             BigInt 地址分区、完整地址值域与 R/W 权限
media/view.js / view.css     双栏视图、树形展开与变量连线
examples/hello-memory/      C++ 演示及其独立的 .vscode 调试配置
test/                       JavaScript 单元测试、可选 GDB 集成测试
tools/package_vsix.py       离线打包与校验值生成
docs/                       使用说明与界面预览
```

扩展直接运行 JavaScript，不需要 TypeScript 编译或 npm 依赖安装。修改扩展与编译示例是独立步骤。

## 在开发宿主中运行

1. 在 Linux / WSL / Remote SSH 的 VS Code 窗口打开**仓库根目录**。
2. 在相同环境安装 C/C++ 扩展。
3. F5 选择 **Run Memory Atlas extension**，启动新的 Extension Development Host 窗口。
4. 新窗口会打开 `examples/hello-memory`。按照 [README](../README.md) 的步骤设置断点，选择 **Debug memory demo (GDB)**。
5. 示例窗口中的 F5 会执行它自己的 `preLaunchTask`，编译 C++ 示例；仓库根目录的扩展宿主配置没有编译任务。
6. 修改源码后重启扩展开发宿主，或在宿主中重新加载窗口；如果只修改了 webview 文件，可关闭内存视图后重开。

不能通过在普通 Python 中 `import collector` 来运行采集器，因为 `gdb` Python 模块只存在于 GDB 中。Windows 本地可以打包和运行模型测试，但完整调试需要 Linux 环境。

## 模型测试

在仓库根目录执行（Node.js 18+）：

```bash
node --test test/model.test.js test/layout.test.js
```

也可以使用 `npm test`；不需要先执行 `npm install`。这些测试不调用 g++，不编译 C++ 或 TypeScript。

当前 19 项测试覆盖：64 位精确地址、半开区间、指针对象和目标、ELF 节归属、连续地址覆盖、未映射空隙、32/64 位上界、大小换算、权限变化、仅执行 / 无权限 / 未知权限，以及错误输入处理。

## 可选：真实 cppdbg / GDB 集成检查

```bash
python3 test/dap_integration.py
```

该脚本面向已验证的 **Linux x86_64、WSL / Remote SSH 的 VS Code Server 环境**，会寻找 `~/.vscode-server/extensions/ms-vscode.cpptools-*-linux-x64/debugAdapters/bin/OpenDebugAD7`，并使用 `/usr/bin/gdb`。

它调试现有的 `/usr/bin/python3`，在 `Py_BytesMain` 停下，检查映射、ELF 节、栈地址、指针、NULL、无地址值及禁止函数调用 / 写操作的行为，不编译 C++。它不是安装扩展前的必选步骤。其他扩展安装路径或架构需要先调整脚本，不能把找不到适配器误认为扩展本身坏了。

生成的快照写到仓库父目录的 `integration-snapshot.json`。快照含本机路径与运行时地址，仅作为本地验证记录，不应提交到公共仓库。

## 生成安装包

Linux：

```bash
python3 tools/package_vsix.py
```

Windows PowerShell：

```powershell
py -3 tools/package_vsix.py
```

可指定输出目录：

```bash
python3 tools/package_vsix.py --out-dir /tmp/memory-atlas-dist
```

脚本从 `package.json` 读取版本，输出 VSIX、源码 ZIP 和 `SHA256SUMS`。默认目录是仓库内的 `dist/`。它按固定文件与目录范围收集源码，忽略 `.git`、`dist`、缓存、VSIX、ZIP 和示例可执行文件；重复打包不会把上一次的包嵌套进去。

改变运行功能时更新 `package.json` 版本和 `CHANGELOG.md`，再测试、打包、从 VSIX 覆盖安装并重新加载窗口。README 内的安装文件名也需随版本更新。

## 推送源码到 GitHub

仓库地址是：

```text
https://github.com/RuiPro/vscode-linux-memory-atlas.git
```

在你的本地仓库目录查看状态，再提交和推送需要的改动：

```bash
git status
git add README.md docs examples package.json CHANGELOG.md tools .vscode .gitignore .gitattributes
git commit -m "docs: expand build and usage guide"
git push -u origin main
```

上面是后续修改时的常规示例。如果交付的本地仓库已经存在提交，不需要重复执行 `git add` / `git commit`，直接推送即可。首次仓库提交必须包含扩展的运行源码，不能只提交文档。

HTTPS 推送可能由 Git Credential Manager 打开浏览器登录。GitHub 不接受普通账号密码作为 Git HTTPS 密码；出现 `401` / `Authentication failed` 时，需要在你自己的 Git 客户端中重新登录有写权限的账号。Windows 上使用 Git for Windows 自带的 Git Credential Manager 时，可以在自己的终端执行：

```powershell
git credential-manager github login --username RuiPro --browser --force
git push -u origin main
```

第一条会由你在浏览器中完成登录；若实际使用的是另一个有仓库写权限的账号，请替换用户名。没有安装 Credential Manager 的环境请使用自己的 Git 客户端登录方式。

也可使用已经绑定到该账号的 SSH 密钥。不要把访问令牌写进远程 URL、脚本或提交记录。

## 用 GitHub Actions 发布安装包

将包含工作流和版本变更的提交推送到 GitHub，再给该提交打版本标签。标签可以带 `v` 前缀，数字必须与该提交的 `package.json` 中的 `version` 一致。下面以尚未创建标签的 0.4.2 为例：

```bash
git tag -a v0.4.2 -m "Linux Memory Atlas 0.4.2"
git push origin v0.4.2
```

`Publish VSIX release` 工作流会运行单元测试、打包并校验 SHA-256，然后将 VSIX、源码 ZIP 和 `SHA256SUMS` 上传到该标签的 Release。工作流使用 GitHub Actions 自带的 `GITHUB_TOKEN`，无需额外配置令牌。

如果标签已存在，打开 **Actions** → **Publish VSIX release** → **Run workflow**，分支选择 `main`，输入 GitHub 上已有的完整标签名，例如 `0.4.2`。工作流从该标签指向的提交构建，并上传到同一标签对应的 Release。

可在仓库的 **Actions** 页面查看进度，完成后从 **Releases** 下载。构建失败可在 Actions 中重跑原任务。重跑会重新上传草稿中由工作流生成的附件，已发布且附件齐全的 Release 会直接跳过。若已发布的 Release 只剩部分附件，需用同一批构建的文件补齐，以保持校验值一致。

`package.json` 的发布者保持 `local-tools`，用于已有本地安装的升级。它不代表已经注册 Marketplace 发布者；本项目当前交付的是 GitHub 源码和 VSIX。

[返回 README](../README.md)
