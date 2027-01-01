"""Read-only preflight for the installed SiYuan Microsoft Store package."""

import hashlib
import json
import sys
from base64 import b64decode
from pathlib import Path, PureWindowsPath
from xml.etree import ElementTree
from zipfile import ZipFile


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify_file(root, entry):
    path = PureWindowsPath(entry.attrib["Name"])
    require(not path.anchor and ".." not in path.parts, "Invalid package path")
    target = root.joinpath(*path.parts)
    require(target.stat().st_size == int(entry.attrib["Size"]), f"Wrong size for {path}")
    digest = hashlib.sha256()
    with target.open("rb") as source:
        for block in entry.findall("{*}Block"):
            data = source.read(65536)
            expected = b64decode(block.attrib["Hash"], validate=True)
            require(data and hashlib.sha256(data).digest() == expected, f"Bad block in {path}")
            digest.update(data)
        require(not source.read(1), f"Missing blocks for {path}")
    return digest.hexdigest()


def inspect(root):
    blockmap = ElementTree.parse(root / "AppxBlockMap.xml")
    require(blockmap.getroot().attrib["HashMethod"].endswith("#sha256"), "Expected SHA-256")
    entries = {file.attrib["Name"]: file for file in blockmap.findall("{*}File")}
    files = {
        "manifest": "AppxManifest.xml",
        "desktop": r"app\SiYuan.exe",
        "kernel": r"app\resources\kernel\SiYuan-Kernel.exe",
        "package": r"app\resources\app\package.json",
        "main": r"app\resources\app\electron-dist\main.js",
        "preload": r"app\resources\app\electron-dist\preload.js",
        "workspace": r"app\resources\stage\build\app\index.html",
    }
    hashes = {key: verify_file(root, entries[path]) for key, path in files.items()}
    manifest = ElementTree.parse(root / files["manifest"])
    identity = manifest.find("{*}Identity").attrib
    require(identity["Name"] == "89C2A984.SiYuan", "Expected the SiYuan Store package")
    # The Store alias named siyuan.exe starts the kernel, not the GUI.
    app = manifest.find("./{*}Applications/{*}Application[@Id='SiYuan']")
    require(app is not None and app.get("Executable") == files["desktop"],
            "Unexpected Store desktop entry")
    alias = app.find("./{*}Extensions/{*}Extension[@Category='windows.appExecutionAlias']")
    require(alias is not None and alias.get("Executable") == files["kernel"],
            "Unexpected Store command target")
    require(alias.find(".//{*}ExecutionAlias[@Alias='siyuan.exe']") is not None,
            "Missing Store command alias")
    require(app.find(".//{*}Protocol[@Name='siyuan']") is not None, "Missing SiYuan protocol")
    package = json.loads((root / "app/resources/app/package.json").read_bytes())
    require(package["main"] == "electron-dist/main.js", "Unexpected Electron entry")
    version = package["version"]
    require(identity["Version"].startswith(version + "."), "Inconsistent app versions")
    with ZipFile("plugins/siyuan/dist/package.zip") as bundle:
        plugin = json.loads(bundle.read("plugin.json"))
        plugin_hash = hashlib.sha256(bundle.read("index.js")).hexdigest()
    require(plugin["name"] == "siyuan-schematic-harness", "Unexpected plugin")
    require("windows" in plugin["backends"] and "desktop" in plugin["frontends"]
            and "windows" in plugin["kernels"], "Plugin does not declare desktop support")
    require(tuple(map(int, version.split("."))) >= tuple(map(int, plugin["minAppVersion"].split("."))),
            "SiYuan is older than the plugin requires")
    return {
        "scope": "store-files-and-plugin-manifest",
        "launched": False,
        "appx": identity["Version"],
        "version": version,
        "entryPoints": {
            "desktop": app.get("Executable"),
            "siyuan.exe": alias.get("Executable"),
            "protocol": "siyuan",
        },
        "hashes": hashes,
        "plugin": plugin_hash,
        "minAppVersion": plugin["minAppVersion"],
    }


if __name__ == "__main__":
    print(json.dumps(inspect(Path(sys.argv[1])), indent=2))
