"""Package the extension and source with only Python's standard library."""
import argparse
import hashlib
import json
from pathlib import Path
import xml.etree.ElementTree as ET
import zipfile

ROOT = Path(__file__).resolve().parents[1]
ROOT_FILES = (
    "package.json", "extension.js", "model.js", "collector.py", "README.md",
    "LICENSE", "CHANGELOG.md", ".gitignore", ".gitattributes", "screenshot.png",
)
SOURCE_TREES = {
    "media": {".js", ".css", ".png", ".svg"},
    "docs": {".md", ".png", ".svg"},
    "examples": {".cpp", ".h", ".hpp", ".json", ".md"},
    "test": {".js", ".py", ".json"},
    "tools": {".py"},
    ".vscode": {".json"},
}
EXCLUDED_PARTS = {".git", "dist", "build", "node_modules", "__pycache__"}


def source_files():
    files = [ROOT / name for name in ROOT_FILES if (ROOT / name).is_file()]
    for directory, suffixes in SOURCE_TREES.items():
        for file in (ROOT / directory).rglob("*"):
            relative = file.relative_to(ROOT)
            if file.is_file() and not file.is_symlink() and file.suffix in suffixes:
                if not any(part in EXCLUDED_PARTS for part in relative.parts):
                    files.append(file)
    return sorted(files, key=lambda p: p.relative_to(ROOT).as_posix())


def manifest(package):
    namespace = "http://schemas.microsoft.com/developer/vsx-schema/2011"
    ET.register_namespace("", namespace)
    result = ET.Element("{%s}PackageManifest" % namespace, Version="2.0.0")
    metadata = ET.SubElement(result, "Metadata")
    ET.SubElement(metadata, "Identity", Language="en-US", Id=package["name"],
                  Version=package["version"], Publisher=package["publisher"])
    ET.SubElement(metadata, "DisplayName").text = package["displayName"]
    ET.SubElement(metadata, "Description", {
        "{http://www.w3.org/XML/1998/namespace}space": "preserve"
    }).text = package["description"]
    ET.SubElement(metadata, "Categories").text = ",".join(package["categories"])
    properties = ET.SubElement(metadata, "Properties")
    for key, value in {
        "Microsoft.VisualStudio.Code.Engine": package["engines"]["vscode"],
        "Microsoft.VisualStudio.Code.ExtensionDependencies": ",".join(package.get("extensionDependencies", [])),
        "Microsoft.VisualStudio.Code.ExtensionKind": ",".join(package["extensionKind"]),
        "Microsoft.VisualStudio.Code.LocalizedLanguages": "",
        "Microsoft.VisualStudio.Code.EnabledApiProposals": "",
        "Microsoft.VisualStudio.Services.Links.Source": package["repository"]["url"],
    }.items():
        ET.SubElement(properties, "Property", Id=key, Value=value)
    installation = ET.SubElement(result, "Installation")
    ET.SubElement(installation, "InstallationTarget", Id="Microsoft.VisualStudio.Code")
    ET.SubElement(result, "Dependencies")
    assets = ET.SubElement(result, "Assets")
    for asset_type, name in [
        ("Microsoft.VisualStudio.Code.Manifest", "package.json"),
        ("Microsoft.VisualStudio.Services.Content.Details", "README.md"),
        ("Microsoft.VisualStudio.Services.Content.License", "LICENSE"),
        ("Microsoft.VisualStudio.Services.Content.Changelog", "CHANGELOG.md"),
    ]:
        ET.SubElement(assets, "Asset", Type=asset_type, Path="extension/" + name, Addressable="true")
    return ET.tostring(result, encoding="utf-8", xml_declaration=True)


def content_types():
    namespace = "http://schemas.openxmlformats.org/package/2006/content-types"
    result = ET.Element("Types", xmlns=namespace)
    for extension, mime_type in {
        "json": "application/json", "js": "application/javascript", "css": "text/css",
        "py": "text/plain", "md": "text/markdown", "cpp": "text/plain",
        "h": "text/plain", "hpp": "text/plain", "png": "image/png", "svg": "image/svg+xml",
        "vsixmanifest": "text/xml", "": "text/plain",
    }.items():
        ET.SubElement(result, "Default", Extension=extension, ContentType=mime_type)
    return ET.tostring(result, encoding="utf-8", xml_declaration=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, default=ROOT / "dist", help="Output directory (default: repository/dist)")
    args = parser.parse_args()
    output = args.out_dir.expanduser().resolve()
    output.mkdir(parents=True, exist_ok=True)
    package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    basename = package["name"] + "-" + package["version"]
    files = source_files()
    required = {"package.json", "extension.js", "collector.py", "model.js", "media/layout.js", "media/view.js", "media/view.css", "README.md", "LICENSE"}
    available = {p.relative_to(ROOT).as_posix() for p in files}
    if required - available:
        raise RuntimeError("Missing required files: " + ", ".join(sorted(required - available)))
    vsix = output / (basename + ".vsix")
    source = output / (basename + "-source.zip")
    with zipfile.ZipFile(vsix, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("extension.vsixmanifest", manifest(package))
        archive.writestr("[Content_Types].xml", content_types())
        for file in files:
            archive.write(file, "extension/" + file.relative_to(ROOT).as_posix())
    with zipfile.ZipFile(source, "w", zipfile.ZIP_DEFLATED) as archive:
        for file in files:
            archive.write(file, basename + "/" + file.relative_to(ROOT).as_posix())
    checksum = output / "SHA256SUMS"
    checksum.write_text("".join(hashlib.sha256(p.read_bytes()).hexdigest() + "  " + p.name + "\n" for p in (vsix, source)), encoding="utf-8")
    for file in (vsix, source, checksum):
        print(file)


if __name__ == "__main__":
    main()
