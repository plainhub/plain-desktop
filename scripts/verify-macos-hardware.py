import os
import plistlib
import subprocess
import sys
from filecmp import cmp
from pathlib import Path

app = Path(sys.argv[1])
contents = app / "Contents"
team = os.environ["APPLE_TEAM_ID"]
packages = Path(os.environ["PLAINAPP_HAL_PACKAGE"]).parent
camera_id = "com.ismartcoding.plain.desktop.camera"
camera = contents / "Library/SystemExtensions" / f"{camera_id}.systemextension"


def check_file(source, bundled):
    if not bundled.is_file() or not cmp(source, bundled, shallow=False):
        sys.exit(f"Missing or changed hardware component: {bundled}")


for device in ("Speaker", "Microphone"):
    for prefix in ("", "Uninstall-"):
        name = f"{prefix}PlainApp-{device}.pkg"
        check_file(packages / name, contents / "Resources" / name)

for bundle, profile in ((app, "PLAINAPP_CAMERA_APP_PROFILE"), (camera, "PLAINAPP_CAMERA_PROFILE")):
    check_file(os.environ[profile], bundle / "Contents/embedded.provisionprofile")

with (camera / "Contents/Info.plist").open("rb") as info:
    metadata = plistlib.load(info)
if metadata["CFBundleIdentifier"] != camera_id or not metadata["CFBundleVersion"]:
    sys.exit("Invalid camera extension identity or version")


def signed_entitlements(bundle):
    return plistlib.loads(subprocess.check_output(["codesign", "-d", "--entitlements", "-", "--xml", bundle]))


with Path("src-tauri/entitlements.plist.identity").open("rb") as source:
    host = plistlib.load(source)
host["com.apple.application-identifier"] = f"{team}.com.ismartcoding.plain.desktop"
host["com.apple.developer.team-identifier"] = team
host["com.apple.developer.system-extension.install"] = True
if signed_entitlements(app) != host:
    sys.exit("Unexpected host entitlements")
template = Path("src-tauri/macos-camera/camera.entitlements").read_bytes()
if signed_entitlements(camera) != plistlib.loads(template.replace(b"TEAM_ID", team.encode())):
    sys.exit("Unexpected camera entitlements")
