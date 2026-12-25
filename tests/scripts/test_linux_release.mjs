import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const root = new URL('../../', import.meta.url)

test('Linux release artifacts are built and smoke-tested on the Ubuntu 24.04 baseline', () => {
  const workflow = readFileSync(new URL('.github/workflows/build-desktop-release.yml', root), 'utf8')
  assert.match(workflow, /- platform: linux\n\s+os: ubuntu-24\.04\b/)
  assert.match(workflow, /linux-smoke:\n[\s\S]*?runs-on: ubuntu-24\.04\b/)
  assert.match(workflow, /provenance:\n[\s\S]*?needs: \[build, linux-smoke, flatpak\]/)
})

test('the Linux installer check extracts the RPM executable with the runner archive tool', () => {
  const workflow = readFileSync(new URL('.github/workflows/build-desktop-release.yml', root), 'utf8')
  const step = workflow.split('      - name: Verify Linux installers\n')[1].split('      - name:')[0]
  const script = step.split('        run: |\n')[1].trimEnd()
  const checked = spawnSync('bash', ['-c', `
    dpkg-deb() {
      mkdir -p "$3/usr/bin"
      cp /bin/sh "$3/usr/bin/plainapp-desktop"
    }
    rpm2cpio() { return 1; }
    cpio() { cat >/dev/null; return 1; }
    cmake() {
      [[ "$*" == '-E tar xf test.rpm -- ./usr/bin/plainapp-desktop' ]] || return 1
      mkdir -p usr/bin
      cp /bin/sh usr/bin/plainapp-desktop
    }
    appimage() {
      mkdir -p squashfs-root/usr/bin
      cp /bin/sh squashfs-root/usr/bin/plainapp-desktop
    }
    bash() {
      shift
      for binary; do test -s "$binary" && printf 'checked %s\\n' "$binary" || return 1; done
    }
    realpath() {
      case "$1" in
        *.AppImage) printf 'appimage\\n' ;;
        *.rpm) printf 'test.rpm\\n' ;;
      esac
    }
    ${script}
  `], { cwd: root, encoding: 'utf8' })
  assert.equal(checked.status, 0, checked.stdout + checked.stderr)
  assert.match(checked.stdout, /checked .*deb/)
  assert.match(checked.stdout, /checked .*rpm/)
  assert.match(checked.stdout, /checked .*squashfs-root/)
})

function check(report) {
  return spawnSync('bash', ['-c', `
    readelf() { printf '%s\\n' "$ELF_REPORT"; }
    export -f readelf
    bash scripts/check-linux-glibc.sh plainapp-desktop
  `], { cwd: root, env: { ...process.env, ELF_REPORT: report }, encoding: 'utf8' })
}

test('the glibc gate accepts the supported ABI and rejects the Preview dependency', () => {
  const definitions = 'Version definition section:\n  Name: GLIBC_2.43\n'
  const imports = 'Version needs section:\n  File: libm.so.6  Cnt: 2\n  Name: GLIBC_2.2.5\n'
  const supported = check(definitions + imports + '  Name: GLIBC_2.39')
  assert.equal(supported.status, 0, supported.stderr)
  assert.match(supported.stdout, /requires at most GLIBC_2\.39/)
  const tooNew = check(imports + '  Name: GLIBC_2.43')
  assert.equal(tooNew.status, 1)
  assert.match(tooNew.stderr, /GLIBC_2\.43/)
  assert.equal(check(imports + '  Name: GLIBC_2.39.1').status, 1)
  assert.equal(check(definitions).status, 1)
})


test('Flatpak consumes the existing Linux build and is required for release provenance', () => {
  const workflow = readFileSync(new URL('.github/workflows/build-desktop-release.yml', root), 'utf8')
  const job = workflow.split('  flatpak:\n')[1].split('  provenance:\n')[0]
  assert.match(job, /needs: build/)
  assert.match(job, /runs-on: ubuntu-26\.04/)
  assert.match(job, /name: release-artifacts-linux/)
  assert.match(job, /scripts\/build-flatpak\.sh "\$deb" "\$flatpak"/)
  assert.match(job, /id=app\.plainapp\.plainapp/)
  assert.match(job, /flatpak --user install --noninteractive -y flatpak-artifacts\/PlainApp-\*\.flatpak/)
  assert.match(job, /cmp "\$location\/files\/bin\/plainapp-desktop"/)
  assert.match(job, /flatpak run --command=cat/)
  assert.match(job, /xvfb-run -a -s "-screen 0 1920x1080x24"/)
  assert.match(job, /python3 plain-desktop\/scripts\/test-flatpak-index\.py "\$id" "\$media" "\$excluded"/)
  assert.match(job, /cp "\$media\/photo\.jpg" "\$excluded\/outside\.jpg"/)
  assert.match(job, /\/\.github\/actions\/locked-core-assets/)
  const smoke = readFileSync(new URL('scripts/test-flatpak-index.py', root), 'utf8')
  assert.match(smoke, /"xdotool", "search", "--onlyvisible"/)
  assert.match(smoke, /"--env=WEBKIT_DISABLE_DMABUF_RENDERER=1"/)
  assert.match(smoke, /mode=ro/)
  assert.match(smoke, /\(1, "ALLOWLIST", "COMPLETED"\)/)
  assert.match(job, /name: release-artifacts-flatpak/)
  assert.match(workflow, /pattern: release-artifacts-\*/)
  assert.match(workflow, /subject-path: release-artifacts\/PlainApp-\*/)
  const config = JSON.parse(readFileSync(new URL('src-tauri/tauri.conf.json', root), 'utf8'))
  assert.equal(config.identifier, 'com.ismartcoding.plain.desktop')
})

test('Flatpak wraps the DEB executable and exports matching desktop metadata without host rules', () => {
  const checked = spawnSync('bash', ['-c', `
    set -euo pipefail
    workspace="$(mktemp -d)"
    trap 'rm -rf "$workspace"' EXIT
    touch "$workspace/test.deb"
    dpkg-deb() {
      if [[ "$1" == -f ]]; then
        case "$3" in Package) echo plain-app;; Architecture) echo amd64;; *) return 1;; esac
      else
        mkdir -p "$3/usr/bin" "$3/usr/share/applications" "$3/usr/share/icons/hicolor/128x128/apps" "$3/usr/lib/udev/rules.d"
        printf binary > "$3/usr/bin/plainapp-desktop"
        printf 'Name=PlainApp\\nExec=plainapp-desktop\\nIcon=plainapp-desktop\\n' > "$3/usr/share/applications/PlainApp.desktop"
        printf icon > "$3/usr/share/icons/hicolor/128x128/apps/plainapp-desktop.png"
        printf rule > "$3/usr/lib/udev/rules.d/70-plainapp-usb.rules"
      fi
    }
    flatpak() {
      local id=app.plainapp.plainapp
      case "$1" in
        build-finish)
          test "$(cat "$2/files/bin/plainapp-desktop")" = binary
          test -x "$2/files/bin/plainapp-desktop"
          grep -Fx "Icon=$id" "$2/files/share/applications/$id.desktop"
          test "$(cat "$2/files/share/icons/hicolor/128x128/apps/$id.png")" = icon
          test ! -e "$2/files/lib/udev"
          test -f "$2/files/share/metainfo/$id.metainfo.xml"
          grep -Fx "  <id>$id</id>" "$2/files/share/metainfo/$id.metainfo.xml"
          grep -Fx "  <launchable type=\\"desktop-id\\">$id.desktop</launchable>" "$2/files/share/metainfo/$id.metainfo.xml"
          grep -Fx "name=$id" "$2/metadata"
          grep -Fx 'runtime=org.gnome.Platform/x86_64/51' "$2/metadata"
          [[ " $* " == *' --device=usb '* && " $* " != *' --device=all '* ]]
          ;;
        build-export) test "$2" = --arch=x86_64 && test "$5" = stable ;;
        build-bundle)
          test "$2" = --arch=x86_64
          test "$3" = --runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo
          test "$6" = "$id"
          test "$7" = stable
          printf bundle > "$5"
          ;;
        *) return 1 ;;
      esac
    }
    install() {
      # BSD install on macOS does not provide GNU install -D.
      mkdir -p "$(dirname "$3")"
      cp "$2" "$3"
      chmod "\${1#-Dm}" "$3"
    }
    export -f dpkg-deb flatpak install
    bash scripts/build-flatpak.sh "$workspace/test.deb" "$workspace/test.flatpak"
    test "$(cat "$workspace/test.flatpak")" = bundle
  `], { cwd: root, encoding: 'utf8' })
  assert.equal(checked.status, 0, checked.stdout + checked.stderr)
})
