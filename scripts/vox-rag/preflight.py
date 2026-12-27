"""Read-only local runtime preflight; no downloads, installs, device settings, or training."""
import argparse
import json
import os
import platform
from pathlib import Path
import sys

GIB=1024**3

def effective_cgroup_limits():
    """Only cgroup v2 effective ancestor limits, when readable."""
    try:
        lines=Path("/proc/self/cgroup").read_text().splitlines()
        relative=next(line.split(":",2)[2] for line in lines if line.startswith("0::"))
        root=Path("/sys/fs/cgroup")
        current=(root/relative.lstrip("/")).resolve()
        if root.resolve() not in (current,*current.parents): return {"high":None,"max":None}
        result={}
        for name in ("high","max"):
            finite=[]
            for directory in (current,*current.parents):
                if directory!=root and root not in directory.parents: continue
                try: value=(directory/f"memory.{name}").read_text().strip()
                except OSError: continue
                if value.isdecimal(): finite.append(int(value))
            result[name]=min(finite) if finite else None
        return result
    except (OSError,StopIteration,ValueError):
        return {"high":None,"max":None}

def inspect_runtime(device):
    try:
        import torch
    except ImportError:
        raise RuntimeError("PyTorch unavailable; no package installation attempted")
    info={"torch":str(torch.__version__),"hip":torch.version.hip,"device":device,
          "python":platform.python_version(),"wsl":platform.system()=="Linux" and "microsoft" in platform.release().lower(),
          "cgroupMemory":effective_cgroup_limits(),"productionEnabled":False}
    if device=="cpu":
        info["bf16"]="not requested"
        return torch,info
    if device!="rocm-bf16" or not info["wsl"] or not torch.version.hip or not torch.cuda.is_available():
        raise RuntimeError("Requested ROCm BF16 requires actual WSL2 HIP CUDA-compatible runtime; no fallback")
    props=torch.cuda.get_device_properties(0)
    arch=getattr(props,"gcnArchName","")
    name=props.name
    if ("7700 XT" not in name and not str(arch).startswith("gfx1101")) or props.total_memory<10*GIB or props.total_memory>14*GIB:
        raise RuntimeError("Expected Radeon RX7700XT/gfx1101 with approximately 12 GiB VRAM")
    # User's existing WSL process constraints. Never change host/cgroup settings.
    limits=info["cgroupMemory"]
    if limits["high"] is None or limits["max"] is None or limits["high"]>5*GIB or limits["max"]>7*GIB:
        raise RuntimeError("Unable to establish MemoryHigh<=5GiB and MemoryMax<=7GiB; use existing bounded WSL unit")
    try:
        if not torch.cuda.is_bf16_supported(including_emulation=False):
            raise RuntimeError("Native BF16 capability not reported")
    except TypeError:
        raise RuntimeError("Runtime cannot distinguish native BF16 from emulation")
    torch.cuda.set_per_process_memory_fraction(.65,0)  # process-local cap only
    # Small deterministic numerical smoke, no model or user data.
    cpu=torch.arange(64,dtype=torch.float32).reshape(8,8)/64
    want=cpu@cpu
    with torch.inference_mode():
        actual=(cpu.to("cuda:0",dtype=torch.bfloat16)@cpu.to("cuda:0",dtype=torch.bfloat16)).float().cpu()
    if not torch.isfinite(actual).all() or not torch.allclose(actual,want,rtol=.02,atol=.02):
        raise RuntimeError("BF16 numerical runtime probe failed; no fallback")
    info.update({"gpuName":name,"gpuArchitecture":arch,"vramBytes":int(props.total_memory),
                 "bf16":"local experimental probe passed; official support not inferred",
                 "probeMaxAbsDiff":float((actual-want).abs().max()),"processVramFraction":.65})
    return torch,info

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--device",choices=("cpu","rocm-bf16"),default="cpu")
    args=parser.parse_args()
    try:
        _,info=inspect_runtime(args.device)
        print(json.dumps({"status":"PREFLIGHT_ONLY",**info},indent=2))
    except RuntimeError as err:
        print(json.dumps({"status":"BLOCKED","reason":str(err),"productionEnabled":False}))
        return 1
    return 0
if __name__=="__main__": raise SystemExit(main())
