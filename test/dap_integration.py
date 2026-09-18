"""Real cppdbg -> GDB -> collector integration. No C++ build."""
import base64, json, queue, subprocess, threading, time, sys, re
from pathlib import Path
root = Path(__file__).resolve().parents[1]
adapter = next(Path.home().glob(".vscode-server/extensions/ms-vscode.cpptools-*-linux-x64/debugAdapters/bin/OpenDebugAD7"))
process = subprocess.Popen([str(adapter)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
messages = queue.Queue()
stash, events = [], []
seq = 0
def read():
    while True:
        headers = {}
        while True:
            line = process.stdout.readline()
            if not line: return
            if line == b"\r\n": break
            key, value = line.decode().split(":", 1)
            headers[key.lower()] = value.strip()
        messages.put(json.loads(process.stdout.read(int(headers["content-length"]))))
threading.Thread(target=read, daemon=True).start()
def send(command, arguments):
    global seq
    seq += 1
    payload = json.dumps({"seq": seq, "type": "request", "command": command, "arguments": arguments}).encode()
    process.stdin.write(("Content-Length: %d\r\n\r\n" % len(payload)).encode() + payload)
    process.stdin.flush()
    return seq
def wait(predicate, timeout=30):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        for index, item in enumerate(stash):
            if predicate(item): return stash.pop(index)
        item = messages.get(timeout=max(.1, deadline-time.monotonic()))
        if item.get("type") == "event": events.append(item)
        if predicate(item): return item
        stash.append(item)
    raise TimeoutError("DAP timeout")
def response(request):
    item = wait(lambda m: m.get("request_seq") == request)
    if not item.get("success"): raise RuntimeError(item)
    return item.get("body", {})
def call(command, arguments): return response(send(command, arguments))
def evaluate(expression, frame, context="watch"):
    return call("evaluate", {"expression":expression,"frameId":frame,"context":context})
try:
    call("initialize", {"clientID":"memory-atlas-test","adapterID":"cppdbg","linesStartAt1":True,
        "columnsStartAt1":True,"pathFormat":"path","supportsRunInTerminalRequest":False})
    launch = send("launch", {"name":"Atlas integration","type":"cppdbg","request":"launch",
        "program":"/usr/bin/python3","args":["-c","pass"],"cwd":"/tmp","MIMode":"gdb",
        "miDebuggerPath":"/usr/bin/gdb","externalConsole":False,"setupCommands":[{"text":"break Py_BytesMain"}]})
    wait(lambda m: m.get("event") == "initialized")
    print(call("setFunctionBreakpoints", {"breakpoints":[{"name":"Py_BytesMain"}]}), flush=True)
    call("configurationDone", {})
    response(launch)
    stopped = wait(lambda m: m.get("event") == "stopped")
    thread = stopped["body"]["threadId"]
    frame = call("stackTrace", {"threadId":thread,"startFrame":0,"levels":1})["stackFrames"][0]["id"]
    def address(register):
        return re.search(r"0x[0-9a-fA-F]+",evaluate("(void*)$"+register,frame)["result"]).group()
    request = {"pc":address("pc"),"sp":address("sp"),"queries":[
        {"expression":"*(int*)$sp","name":"stack_lvalue","value":""},
        {"expression":"*(void**)$sp","name":"stack_pointer","value":""},
        {"expression":"does_not_exist","name":"unavailable","value":""},
        {"expression":"1","name":"constant","value":""},
        {"expression":"(int*)0","name":"null_pointer","value":""},
        {"expression":"malloc(4)","name":"blocked_function","value":""},
        {"expression":"*(int*)$sp = 10","name":"blocked_write","value":""}
    ]}
    marker = "__ATLAS_INTEGRATION__"
    source = "ATLAS_REQUEST = "+repr(request)+"\nATLAS_MARKER = "+repr(marker)+"\n"+(root/"collector.py").read_text()
    encoded = base64.b64encode(source.encode()).decode()
    previous = len(events)
    result = evaluate("-exec python exec(__import__('base64').b64decode('"+encoded+"'))",frame,"repl")
    output = result.get("result","")
    if marker not in output:
        output = "".join(e.get("body",{}).get("output","") for e in events[previous:] if e.get("event")=="output")
    snapshot = json.loads(output.split(marker)[1])
    assert "error" not in snapshot, snapshot
    assert snapshot["maps"] and snapshot["sections"]
    assert snapshot["addressBits"] == 64
    variables = {v["name"]:v for v in snapshot["variables"]}
    assert int(variables["stack_lvalue"]["address"],16)==int(request["sp"],16)
    assert "target" in variables["stack_pointer"]
    assert "error" in variables["unavailable"]
    assert "addressError" in variables["constant"]
    assert variables["null_pointer"]["target"]=="0x0"
    assert "error" in variables["blocked_function"]
    assert "error" in variables["blocked_write"]
    stack = next(m for m in snapshot["maps"] if m["path"]=="[stack]")
    assert int(stack["start"],16)<=int(request["sp"],16)<int(stack["end"],16)
    assert any(s["name"]==".text" for s in snapshot["sections"])
    assert address("sp")==request["sp"], "Collector changed frame"
    snapshot["dapScopes"]=call("scopes",{"frameId":frame})
    destination = root.parent/"integration-snapshot.json"
    destination.write_text(json.dumps(snapshot,indent=2))
    print(json.dumps({"status":"PASS","mappings":len(snapshot["maps"]),"sections":len(snapshot["sections"]),
        "variables":list(variables),"snapshot":str(destination),"adapter":str(adapter)}))
    call("disconnect",{"terminateDebuggee":True})
except Exception:
    print(json.dumps({"events":events[-12:],"stash":stash[-5:]},indent=2),file=sys.stderr)
    raise
finally:
    if process.poll() is None:
        process.terminate()
        try: process.wait(timeout=5)
        except subprocess.TimeoutExpired: process.kill()
