# macOS window focus

This copy of wry 0.57.0 uses the crates.io sources. The change in
`src/wkwebview/mod.rs` guards application activation with `attributes.focused`.
PlainApp creates its screenshot window with `.focused(false)`. Unconditional
activation during webview creation can bring the main window forward before
the screenshot panel is ready.

When updating wry, check whether upstream respects this flag on macOS. If it
does, remove the local patch. Test Control–Command–X from a different app,
press the shortcut again, and cancel with Escape. The original app should
remain frontmost throughout. Also check text annotation and clipboard copy.
