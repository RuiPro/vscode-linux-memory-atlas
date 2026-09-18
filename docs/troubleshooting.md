# 故障排查

先确认：**VS Code 当前窗口连接到正确的 Linux 环境，调试类型是 cppdbg / GDB，程序停在断点，而且断点位于变量初始化之后。**

## 找不到 Memory Atlas 命令或定位按钮

1. 在扩展面板搜索 `@installed memory atlas`，确认 Linux Memory Atlas 已安装、启用。
2. 如果使用 WSL / SSH，检查它是否安装在对应的远程环境；只有 Windows 本地安装不够。
3. 更新 VSIX 后执行 `Developer: Reload Window`。
4. 确认 VS Code 至少为 1.93，并且当前是你信任的工作区。
5. 原生变量行的靶心按钮和右键菜单仅在 **cppdbg 会话暂停时**显示；鼠标移到变量行可看到按钮。

普通点击 VS Code 原生变量文字不会触发联动；点击靶心、使用右键菜单，或直接点击 Memory Atlas 自己的变量列表。

## 提示「请启动 cppdbg / GDB 调试并停在断点」

检查 `.vscode/launch.json`：

```json
"type": "cppdbg",
"MIMode": "gdb",
"miDebuggerPath": "/usr/bin/gdb"
```

直接在终端执行 `./memory-demo` 不是 VS Code 调试会话。按 F5 开始调试，并确认程序真正停住。Windows 的 `cppvsdbg`、CodeLLDB、LLDB 不在当前支持范围内。

## 程序一下就结束，或页面一直是旧快照

先在示例带有 `BREAKPOINT` 注释的 `std::cout` 行放置断点，再按 F5。不要把断点只放在注释或空白行。

运行期间或进程退出后，扩展保留的是历史快照，并会置灰提示。只有下一次暂停才会重新采集。重新运行后，地址可能变化，这是正常现象。

## 断点是空心的，变量显示 optimized out，或找不到源文件

- 用 `-g -O0` 编译并确认构建成功，没有运行旧文件。
- `launch.json` 的 `program` 必须与编译输出的路径完全一致。
- 不要在调试前剥离符号；优化、内联、寄存器分配都可能影响变量地址。
- 开启远程窗口后使用 Linux 路径；确认源文件与可执行文件来自同一次构建。
- 初始停在 `main` 入口时，局部变量可能还没初始化，继续到示例的指定断点再观察。

## GDB Python 错误或未收到数据

在与调试会话相同的 Linux 终端执行：

```bash
gdb -q -nx -batch -ex 'python import gdb; print("GDB Python OK")'
```

应输出 `GDB Python OK`。如果出现 `Undefined command: python` 或提示该构建不支持 Python，换用发行版中带 Python 支持的 GDB，并让 `miDebuggerPath` 指向它。单独安装系统 Python 无法给一个未启用 Python 的 GDB 添加此功能。

不要在普通 Python 解释器里执行 `collector.py`；它使用的 `gdb` 模块由 GDB 自身提供。

## 无法读取 /proc/PID/maps，或提示不支持远程 / core

采集器读取的是 **GDB 所在 Linux 系统**的 `/proc/PID/maps`。GDB 和目标进程应处于同一可见进程环境，并有权限读取该文件。

- VS Code 的 WSL / Remote SSH 窗口内运行原生 GDB 属于支持场景。
- `target remote`、gdbserver、core dump 当前不支持；不要通过手工更改映射文件来绕过。
- 容器、权限隔离或 attach 限制可能使进程不可见。先确认同一环境下的 GDB 本身能正常调试，再检查 Memory Atlas 输出。

## 变量存在，但没有地址

不是所有调试值都有可取的内存地址：寄存器值、优化掉的变量、位域、常量表达式可能没有独立存储；调试器的 pretty-printer 也可能展示不能作为 GDB 表达式求值的合成项。

可先在输入框尝试简单变量名或成员表达式，如 `a`、`ptr`、`*ptr`、`object.member`。全局变量未出现在局部变量列表时也可以手动输入。不要用带副作用的表达式或函数调用。

C++ 引用显示的是被引用对象地址，不推测编译器可能生成的隐藏引用存储。

## 为什么 ptr 同时出现在栈和堆

`ptr` 本身是一个保存地址的变量：

- 蓝线标记 `&ptr`，即指针变量自身的存储位置。
- 黄线标记 `ptr` 保存的地址，即它指向的对象。

示例中指针对象通常在栈，而 `new int` 分配的对象通常在堆。较大的分配可能位于匿名映射。指向一个已映射地址也不证明对象尚未释放。

## 未映射区为什么有几十 TB，甚至 16 EB

视图展示虚拟地址**值域**，不是电脑的物理内存条。相邻映射之间可以有大空隙，这些地址当前并没有进程映射；尾部还可能包含架构空洞或非用户地址。

大小采用 1024 换算并四舍五入，`16 EB` 可能是接近该大小的地址跨度。悬停大小可看精确字节数。末行的 `2^64` 是不包含的上界，不是一个可以解引用的 64 位指针值。

## 为什么两个相邻区段都叫映射区，R/W 看起来相同

合并条件是类别和**完整**映射权限一致。例如 `r--p` 与 `r-xp` 的 R/W 一样，但执行权限不同，仍然分行。悬停标签或展开实际映射可以查看原始权限。

未映射区、已映射但 `---p` 的保护区、仅可执行的 `--xp` 都不具备映射表中的 R/W 权限，但含义不同。请结合名称、说明和原始权限阅读。

## 打包报错或生成物不在预期目录

在含有 `package.json` 的仓库根目录执行：

```bash
python3 tools/package_vsix.py
```

默认输出到该仓库的 `dist`。Windows 可以用 `py -3` 或 `python`。可显式指定 `--out-dir`。脚本只依赖 Python 标准库，不需要运行 `npm install`、`tsc` 或 `vsce`。

如果你下载的是早期版本，请先查看该版本的 README；0.4.1 统一了默认输出目录。

## 反馈时附上什么

打开「视图 → 输出」，下拉选择 **Memory Atlas**；同时查看「调试控制台」是否有 GDB 错误。

提交 [Issue](https://github.com/RuiPro/vscode-linux-memory-atlas/issues) 时，请提供：Linux / WSL / SSH 环境、VS Code 和 C/C++ 扩展版本、`gdb --version`、复现步骤、错误文本，以及去除敏感路径后的最小 `launch.json` 和示例。不要附带令牌或凭据。

[返回 README](../README.md)
