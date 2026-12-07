# Linux Memory Atlas · 内存布局

在 VS Code 中查看 **Linux C/C++ 进程的虚拟内存布局**：各区段的真实起止地址、大小、R/W 权限，以及变量自身和指针目标所在的位置。

支持 **Linux + g++ + GDB + Microsoft C/C++（cppdbg）**。Windows 用户通过 WSL 使用，也可以通过 Remote SSH 调试 Linux 主机上的程序。

当前版本 **0.4.2** 固定了内存视图顶部栏，修复了滚动时的变量连线错位，并加入区段筛选。

## 从哪里开始

| 你的目标 | 对应步骤 |
| --- | --- |
| 从源码生成可安装的扩展 | [打包扩展](#1-从源码打包扩展) |
| 安装已获得的 `.vsix` | [安装扩展](#2-安装扩展) |
| 第一次用 g++ / GDB 查看内存 | [运行完整示例](#3-编译和调试-c-示例) |
| 接入现有 C++ 工程 | [使用自己的项目](#4-用于已有的-c-工程) |
| 理解 R/W、未映射区和变量连线 | [阅读内存视图](#5-如何阅读内存视图) |
| 扩展不显示、变量没地址、断点无效 | [故障排查](docs/troubleshooting.md) |
| 修改扩展、测试、重新打包或发布 | [开发与发布](docs/development.md) |

本扩展由 **JavaScript + GDB 内置 Python** 实现，源码可以直接运行，**没有 TypeScript 编译步骤，也不需要 npm install**。生成 `.vsix` 是打包扩展；`g++` 编译的是你准备调试的 C++ 程序。

## 预览

![Memory Atlas 调试截图，显示区段筛选、映射权限和指针连线](./screenshot.png)

<details>
<summary>展开查看完整内存视图</summary>

![Memory Atlas：连续地址视图、R/W 标签及变量定位](docs/images/overview.png)

这是标记为「测试数据」的界面示例，用于演示布局；不是你的程序的实时内存截图。
</details>

## 环境要求

| 组件 | 要求 / 用途 |
| --- | --- |
| VS Code | 1.93 或更新版本 |
| Microsoft C/C++ 扩展 | 扩展 ID：`ms-vscode.cpptools`；提供 `cppdbg` 调试器 |
| Linux | 被调试程序和 GDB 必须运行在同一 Linux 环境；需要 `/proc` |
| GDB | 建议 12+，必须启用 Python 支持；调试配置使用 `MIMode: gdb` |
| g++ | 用于编译你的 C++ 程序；示例使用 C++17 |
| Python 3.9+ | 仅从源码打包扩展时需要单独的 `python3` / `python` 命令 |
| Node.js 18+ | 仅运行 JavaScript 开发测试时需要；安装和使用 VSIX 不需要额外安装 Node.js |

既有调试集成验证环境为 WSL Ubuntu x86_64、GDB 15.1、cppdbg 1.32.2。其他架构与版本需要自行验证。

Ubuntu / Debian 可以在 **Linux 终端**安装调试和示例编译所需工具：

```bash
sudo apt update
sudo apt install build-essential gdb python3 git
```

检查工具是否可用：

```bash
g++ --version
gdb --version
python3 --version
gdb -q -nx -batch -ex 'python import gdb; print("GDB Python OK")'
```

最后一条应输出 `GDB Python OK`。系统有 Python 并不代表 GDB 已启用 Python 支持，扩展需要的是 **GDB 内部的 Python**。

## 1. 从源码打包扩展

### Linux / WSL / Remote SSH

在对应的 Linux 终端中执行：

```bash
git clone https://github.com/RuiPro/vscode-linux-memory-atlas.git
cd vscode-linux-memory-atlas
python3 tools/package_vsix.py
```

运行后会生成：

```text
dist/
├── linux-memory-atlas-0.4.2.vsix
├── linux-memory-atlas-0.4.2-source.zip
└── SHA256SUMS
```

- `.vsix`：安装到 VS Code 的扩展包。
- `-source.zip`：可供再次开发和打包的源码，包含示例与说明，不包含 `.git`、生成的安装包或编译产物。
- `SHA256SUMS`：两个压缩包的 SHA-256 校验值。在仓库根目录执行 `cd dist` 后运行 `sha256sum -c SHA256SUMS` 可检查文件完整性；之后用 `cd ..` 回到仓库根目录。

如果拿到的是源码 ZIP，先解压，再进入同时包含 `package.json` 和 `tools/` 的那一层目录，运行同一条 Python 命令即可。打包脚本不依赖 Git，也不访问网络。

### Windows PowerShell

Windows 可以生成相同的 VSIX，实际调试仍须在 Linux / WSL / Remote SSH 内完成：

```powershell
git clone https://github.com/RuiPro/vscode-linux-memory-atlas.git
Set-Location vscode-linux-memory-atlas
py -3 tools/package_vsix.py
```

如果没有 `py` 启动器但已安装 Python 3，用 `python tools/package_vsix.py`。生成目录同样为 `dist`。

## 2. 安装扩展

### Linux 本地 VS Code

1. 打开 VS Code 的扩展面板，安装 Microsoft 的 **C/C++**（`ms-vscode.cpptools`）。
2. 按 `Ctrl+Shift+P` 打开命令面板，执行 **Extensions: Install from VSIX...**（从 VSIX 安装）。
3. 选择生成的 `dist/linux-memory-atlas-0.4.2.vsix`。
4. 安装完成后执行 **Developer: Reload Window**（重新加载窗口）。
5. 打开你信任的 C++ 项目文件夹；扩展不在受限模式的工作区中启用。

也可以在具有 `code` 命令的 Linux 本地终端安装：

```bash
code --install-extension ms-vscode.cpptools
code --install-extension ./dist/linux-memory-atlas-0.4.2.vsix --force
```

更新旧版本时重新选择新版 VSIX，再重新加载窗口即可。发布者 ID 沿用 `local-tools`，可以覆盖升级已有的本地安装。

### Windows + WSL

1. Windows 端安装 VS Code 和 **WSL** 扩展（`ms-vscode-remote.remote-wsl`）。
2. 进入 WSL 终端，在 Linux 中完成前面的环境准备和源码打包。
3. 在项目目录执行 `code .`，确认 VS Code 左下角显示 **WSL: 你的发行版**。
4. 在这个 WSL 窗口中安装 C/C++ 和 Memory Atlas；扩展面板中应显示它们安装在 **WSL 环境**。如果只有 Windows 本地安装，请选择 **Install in WSL**。
5. 在 WSL 窗口执行从 VSIX 安装，选择对应的 `.vsix`，然后重新加载窗口。

调试配置中的程序、GDB 和工作目录都使用 **Linux 路径**，例如 `/home/me/project`；不要把 `C:\...` 直接写进 Linux 的 `program` 或 `miDebuggerPath`。WSL 可通过 `/mnt/c/...` 访问 Windows 文件。

### Remote SSH

先用 VS Code Remote SSH 打开目标 Linux 主机上的文件夹，再在该远程窗口安装 C/C++ 和 Memory Atlas。`g++`、GDB、示例程序和 `/proc` 都属于该 Linux 主机。

这里支持的是 **VS Code 远程窗口内的 Linux 原生 GDB 调试**，不等同于 GDB 的 `target remote` / `gdbserver`；后者当前不支持。

## 3. 编译和调试 C++ 示例

仓库已提供 [examples/hello-memory](examples/hello-memory)：

```text
examples/hello-memory/
├── main.cpp
└── .vscode/
    ├── tasks.json
    ├── launch.json
    └── extensions.json
```

### 第一步：把示例目录作为工作区打开

从仓库根目录，在 Linux / WSL / SSH 终端执行：

```bash
code examples/hello-memory
```

必须打开 `hello-memory` **文件夹**，而不是只打开 `main.cpp` 文件。以下配置中的 `${workspaceFolder}` 指的就是这个文件夹；仓库根目录另有用于开发扩展的 F5 配置。

### 第二步：编译程序

在这个 VS Code 窗口的 Linux 集成终端执行：

```bash
g++ -std=c++17 -g -O0 -fno-omit-frame-pointer -Wall -Wextra main.cpp -o memory-demo
./memory-demo
```

参数的含义：

| 参数 | 用途 |
| --- | --- |
| `-std=c++17` | 选择示例使用的 C++ 标准 |
| `-g` | 生成 GDB 需要的源代码、类型和变量调试信息 |
| `-O0` | 关闭优化，便于初学时观察变量；不保证所有表达式都有可取的地址 |
| `-fno-omit-frame-pointer` | 保留帧指针，便于理解调用栈；不是扩展的硬性要求 |
| `-Wall -Wextra` | 显示常用编译警告 |
| `-o memory-demo` | 指定生成的可执行文件名称 |

这里直接运行程序仅用于检查能否正常启动。要查看内存视图，还需要下面的 **断点调试**，程序正常运行结束后不会保持可查询的实时地址。

### 第三步：理解编译与调试配置

`.vscode/tasks.json` 已提供固定编译 `main.cpp` 的任务，不受当前编辑器打开的是哪个文件影响：

```json
{
  "version": "2.0.0",
  "tasks": [
    {
      "label": "C++: build memory demo",
      "type": "process",
      "command": "/usr/bin/g++",
      "args": ["-std=c++17", "-g", "-O0", "-fno-omit-frame-pointer", "-Wall", "-Wextra", "${workspaceFolder}/main.cpp", "-o", "${workspaceFolder}/memory-demo"],
      "options": { "cwd": "${workspaceFolder}" },
      "problemMatcher": ["$gcc"],
      "group": { "kind": "build", "isDefault": true }
    }
  ]
}
```

`.vscode/launch.json` 告诉 C/C++ 扩展使用哪个程序和哪个 GDB：

```json
{
  "version": "0.2.0",
  "configurations": [
    {
      "name": "Debug memory demo (GDB)",
      "type": "cppdbg",
      "request": "launch",
      "program": "${workspaceFolder}/memory-demo",
      "args": [],
      "stopAtEntry": false,
      "cwd": "${workspaceFolder}",
      "environment": [],
      "externalConsole": false,
      "MIMode": "gdb",
      "miDebuggerPath": "/usr/bin/gdb",
      "setupCommands": [
        { "text": "-enable-pretty-printing", "ignoreFailures": true }
      ],
      "preLaunchTask": "C++: build memory demo"
    }
  ]
}
```

按 F5 时，`preLaunchTask` 会先调用 `g++` 编译，再启动调试；其名称必须与 `tasks.json` 中的 `label` 一致。这是你运行示例时主动触发的构建任务，Memory Atlas 自身不会编译你的程序。

如果希望完全手动编译，可删除 `preLaunchTask`，每次修改 `main.cpp` 后自行执行前面的 `g++` 命令。若编译器或 GDB 不在 `/usr/bin`，用 `command -v g++`、`command -v gdb` 查看真实路径并修改配置。

### 第四步：在变量初始化之后暂停

1. 打开 `main.cpp`，找到带有 `BREAKPOINT` 注释的 `std::cout` 行。
2. 点击这行左侧行号旁的空白处，放置红色断点。
3. 在「运行和调试」选择 **Debug memory demo (GDB)**，按 F5。
4. 程序停在这行时，前面的 `a`、`ptr`、`res` 已完成初始化；黄色高亮行本身尚未执行。
5. 如果编译报错，先解决编译错误，不要选择继续调试旧的可执行文件。

### 第五步：打开内存视图并定位变量

1. 程序保持暂停，命令面板执行 **Memory Atlas: 打开进程内存布局**。
2. 在原生「运行和调试 → 变量」中，将鼠标移到 `ptr`，点击行旁的 **靶心定位按钮**；也可以右键选择 **在内存布局中定位**。
3. 扩展左侧会显示变量值、变量自身地址和指针目标地址，并在右侧分别用蓝线和黄线定位。
4. 也可以直接点击扩展自己的变量列表，或在输入框中输入 `a`、`ptr`、`*ptr` 等表达式后点「定位」。
5. 按 F10 单步后视图会重新采集；必要时点右上角「刷新」。在调用堆栈切换栈帧后，查询基于新选中的帧。
6. 按 F5 继续运行时，界面会变灰并显示旧快照提示；下一次暂停后才代表新的进程状态。

**原生变量列表的普通文字单击不会自动定位。** 当前实现使用 VS Code 公开的变量行按钮与右键菜单；扩展内的变量列表支持普通单击。

可以在示例的断点处尝试以下表达式：

| 表达式 | 观察内容 | 常见位置，以实际结果为准 |
| --- | --- | --- |
| `a`、`res` | 普通局部变量、局部 const 对象的存储 | 栈；局部 const 不意味着 `.rodata` |
| `ptr` | 指针对象自身，以及它保存的目标地址 | 指针自身通常在栈；小块 `new` 的目标常在堆 |
| `*ptr` | 指针指向的那个 int 对象 | 与 `ptr` 的黄线目标地址一致 |
| `global_initialized`、`static_initialized` | 有非零初值的全局 / 静态对象 | 通常为 `.data` |
| `global_zero`、`static_zero` | 零初始化的全局 / 静态对象 | 通常为 `.bss` |
| `readonly_text` | 只读字符数组 | 通常为 `.rodata` |
| `main` | 函数地址 | 通常为 `.text` |

全局变量若没有出现在左侧的当前栈帧列表，可以通过输入框单独定位。表达式不允许赋值、自增或调用被调试程序中的函数；不要用 `malloc(...)`、`new ...`、`foo()` 获取地址。

## 4. 用于已有的 C++ 工程

不需要把示例文件复制进你的项目，也不需要改用单文件 g++ 构建：

1. 使用你现有的构建方式生成带调试信息的程序。初次排查建议 Debug 构建或 `-g -O0`，尽量避免变量被优化掉。
2. 保留自己的 `tasks.json` 或构建命令，把 `launch.json` 的 `program` 指向**真实生成的可执行文件**，并设置正确的 `cwd`、`args`、环境变量。
3. 确认调试类型是 `cppdbg`、`MIMode` 是 `gdb`，GDB 与进程处于同一 Linux 环境。不能改成 Windows 的 `cppvsdbg`。
4. 在目标变量作用域内、变量初始化后的语句设置断点，选择相应调用栈帧，再打开 Memory Atlas。
5. 多文件工程请保留原有链接参数、库路径及构建系统；示例编译任务只适用于单个 `main.cpp`。

扩展也可以配合 Linux 原生 GDB 的 attach 会话使用，但操作系统必须允许附加到该进程；当前示例演示的是 launch 会话。

## 5. 如何阅读内存视图

- **起 / 止**是区段的真实虚拟地址，采用 `[起, 止)`，结束地址为排他上界。三项筛选全部勾选时，相邻行的起止地址相接。
- **大小**：直接显示在区段行上，每级按 1024 换算为 B / KB / MB / GB / TB / PB / EB；悬停可看精确字节数。
- **R / W**：R 为读取、W 为写入。亮色表示映射允许，灰色划线表示不允许，虚线表示权限未知；悬停标签可看原始权限字符串。
- **蓝线 / 黄线**：蓝线指变量对象自身的地址，黄线指针保存的目标地址。对 `int* ptr`，`&ptr` 和 `ptr` 是两个不同地址。
- **折叠树**：点击区段名称展开；库、映射和 ELF 节位于所属区段下，默认不展开。权限变化或中间有空隙时分成不同区段。
- **程序其他区域**：主程序其余 ELF 节、文件头、对齐空间等。
- **系统辅助区**：进程映射表里的 vDSO、vvar、vsyscall 等辅助映射。
- **未映射区域**：当前进程映射表中没有对应区间。它不是这台电脑「空闲了多少物理内存」，也不是显示错误；虚拟地址空间本来就允许有很大的空隙。
- **不可访问 · 已映射**：存在映射但没有 r/w/x 权限，与「未映射」不同。仅可执行的映射也会让 R/W 都置灰，但不属于无任何访问权限。
- 顶部的「查看未映射区域」「查看不可读」「查看不可写」默认勾选。取消第一项会隐藏未映射空隙，后两项分别隐藏已知不可读和已知不可写的映射。目标区段被隐藏时，对应连线会暂时收起，变量卡片仍显示地址。

完整视图覆盖指针位宽内的地址值域：64 位到排他上界 `2^64`，32 位到 `2^32`。尾部可以包含架构空洞和非用户地址，不能据此推断整个内核地址布局，也不代表所有地址都可用于分配。行高是示意比例，不按字节数绘制。

## 准确性与当前限制

- 映射来自 GDB 所在主机的 `/proc/PID/maps`，ELF 节地址来自 GDB 的 `info files`，使用本次运行的重定位地址；不同运行的地址可能不同。
- 运行中不能实时查询；页面保留的旧快照会有明确提示。
- 自动读取当前帧的非昂贵变量作用域，最多 100 项；不是进程全部对象的穷举清单。成员可以通过原生变量定位按钮或输入框查询。
- 优化掉的变量、寄存器值、位域、无存储常量可能没有可取地址。C++ 引用显示被引用对象的地址。
- `new` / `malloc` 的大块内存可能在匿名映射中，不能把所有匿名映射都当作堆；未标注的线程栈也不猜测归类。
- 指针落在有映射的地址，不代表对象仍存活。扩展不跟踪 malloc/free 生命周期。
- R/W 来自映射表，不是对任意地址实际读写成功的保证，也不代表 C++ const 语义。
- 当前不支持 gdbserver、core dump、LLDB、CodeLLDB 或 Windows 原生调试。优化内联帧出现相同 PC/SP 时，帧匹配可能存在歧义。
- 不写入目标内存，不主动改变 ASLR，不自动编译程序；无遥测和外部服务依赖。

## 验证状态

0.4.0 已通过 19 项 JavaScript 模型测试，以及界面布局、变量连线、权限标签与真实 GDB 快照回放检查。0.4.1 已通过同样的 19 项模型测试，并完成示例配置与文档一致性检查、压缩包完整性检查、源码 ZIP 独立再打包和隔离环境中的 VSIX 安装验证。本次没有重新进行实际 C++ 调试验证。

**新增 C++ 示例没有在本次交付中编译或执行。** 请在自己的 Linux 环境按上面的命令手动编译、设置断点并验证；如果有编译错误或扩展报错，请附上报错内容和环境版本。

## 参考与许可

安装、编译与调试配置的官方参考：

- [VS Code：在 Linux 上使用 GCC / GDB](https://code.visualstudio.com/docs/cpp/config-linux)
- [VS Code：从 VSIX 安装扩展](https://code.visualstudio.com/docs/configure/extensions/extension-marketplace#_install-from-a-vsix)
- [VS Code：WSL 开发与扩展安装位置](https://code.visualstudio.com/docs/remote/wsl)
- [GCC：调试信息选项](https://gcc.gnu.org/onlinedocs/gcc/Debugging-Options.html)

本项目采用 [MIT License](LICENSE)。问题反馈请使用 [GitHub Issues](https://github.com/RuiPro/vscode-linux-memory-atlas/issues)。
