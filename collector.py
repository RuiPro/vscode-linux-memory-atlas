"""Executed inside the user's paused GDB. No inferior code is executed."""
import gdb
import json
import re
import os


def atlas_collect(request):
    inferior = gdb.selected_inferior()
    connection = getattr(inferior, "connection", None)
    if connection is None or connection.type != "native":
        raise RuntimeError("初版仅支持 Linux 原生 GDB 进程调试（包括 WSL / Remote SSH）。不支持 core 或 gdbserver。")
    if not inferior.pid:
        raise RuntimeError("请先启动程序并停在断点。")
    result = {"pid": inferior.pid, "maps": [], "sections": [], "variables": [], "warnings": []}
    result["addressBits"] = int(gdb.lookup_type("void").pointer().sizeof) * 8
    # Read /proc on the debugger's Linux host, never on the VS Code UI host.
    with open("/proc/%d/maps" % inferior.pid, encoding="utf-8", errors="replace") as stream:
        for line in stream:
            parts = line.rstrip().split(None, 5)
            lo, hi = parts[0].split("-")
            result["maps"].append({"start": "0x" + lo, "end": "0x" + hi,
                "perms": parts[1], "offset": "0x" + parts[2],
                "path": parts[5] if len(parts) > 5 else ""})
    result["executable"] = os.readlink("/proc/%d/exe" % inferior.pid)
    # info files reports relocated addresses, including PIE and loaded libraries.
    section_text = gdb.execute("info files", to_string=True)
    pattern = re.compile(r"^\s*(0x[0-9a-fA-F]+)\s*-\s*(0x[0-9a-fA-F]+)\s+is\s+(\S+)(?:\s+in\s+(.+))?\s*$")
    for line in section_text.splitlines():
        match = pattern.match(line)
        if match:
            lo, hi, name, module = match.groups()
            if int(hi, 16) > int(lo, 16):
                result["sections"].append({"start": lo, "end": hi, "name": name,
                    "module": module or result["executable"]})
    if not result["sections"]:
        result["warnings"].append("GDB 未返回可解析的节信息；映射地址仍然有效，但无法标注 ELF 节。")

    queries = request.get("queries", [])
    if not queries:
        return result
    previous_thread = gdb.selected_thread()
    try:
        previous_frame = gdb.selected_frame()
    except gdb.error:
        previous_frame = None
    try:
        target = None
        wanted_pc = int(request["pc"], 16)
        wanted_sp = int(request["sp"], 16)
        threads = list(inferior.threads())
        if previous_thread in threads:
            threads.remove(previous_thread)
            threads.insert(0, previous_thread)
        for thread in threads:
            if not thread.is_stopped():
                continue
            thread.switch()
            frame = gdb.newest_frame()
            for _ in range(512):
                if frame is None:
                    break
                try:
                    if frame.pc() == wanted_pc and int(frame.read_register("sp")) == wanted_sp:
                        target = frame
                        break
                except gdb.error:
                    pass
                frame = frame.older()
            if target is not None:
                break
        if target is None:
            raise RuntimeError("无法匹配 VS Code 当前栈帧，已停止变量求值以避免显示错误地址。")
        target.select()
        result["frame"] = {"name": target.name(), "pc": hex(wanted_pc), "sp": hex(wanted_sp)}
        # No overloaded operators or user function calls may execute in the inferior.
        with gdb.with_parameter("may-call-functions", False):
            for query in queries:
                item = dict(query)
                try:
                    expression = query["expression"]
                    if re.search(r"[=;{}\n\r]|\+\+|--", expression):
                        raise RuntimeError("仅支持读取变量地址；不接受赋值、自增或命令表达式。")
                    value = gdb.parse_and_eval(expression)
                    if value.is_optimized_out:
                        raise RuntimeError("变量已被优化掉，没有可用地址。")
                    if getattr(value, "is_unavailable", False):
                        raise RuntimeError("变量当前不可用。")
                    value_type = value.type.strip_typedefs()
                    item["type"] = str(value.type)
                    reference_codes = (gdb.TYPE_CODE_REF, getattr(gdb, "TYPE_CODE_RVALUE_REF", -1))
                    if value_type.code in reference_codes:
                        item["note"] = "引用：地址表示被引用对象；不推断引用本身的隐藏存储。"
                        value = value.referenced_value()
                        value_type = value.type.strip_typedefs()
                    try:
                        item["size"] = int(value_type.sizeof)
                    except (gdb.error, TypeError):
                        pass
                    address = value.address
                    if address is not None:
                        item["address"] = hex(int(address))
                    else:
                        item["addressError"] = "无可寻址存储（可能在寄存器中、为常量或位域）。"
                    if value_type.code == gdb.TYPE_CODE_PTR:
                        try:
                            item["target"] = hex(int(value))
                        except gdb.error as error:
                            item["targetError"] = str(error)
                except Exception as error:
                    item["error"] = str(error)
                result["variables"].append(item)
    finally:
        if previous_thread is not None and previous_thread.is_valid():
            previous_thread.switch()
        if previous_frame is not None and previous_frame.is_valid():
            previous_frame.select()
    return result


try:
    _atlas_response = atlas_collect(ATLAS_REQUEST)
except Exception as _atlas_error:
    _atlas_response = {"error": str(_atlas_error)}
gdb.write(ATLAS_MARKER + json.dumps(_atlas_response, ensure_ascii=True) + ATLAS_MARKER + "\n")
