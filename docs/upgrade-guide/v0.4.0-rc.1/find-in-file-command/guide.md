---
kind: upgrade-guide
description: "The document.find shortcut command is removed; Find in file belongs to the code viewer and the plain-text find bar opens from the preview header."
---

# `document.find` is removed; Find in file belongs to the code viewer

English | [中文](guide.zh.md)

## Change

The fork's `document.find` command opened its own find bar over any text preview with `Ctrl+F` (`Cmd+F` on macOS), code files included, and painted the matches inside the code body.

That command no longer exists. Code files now render through the CodeMirror-based `ui-code-viewer`, whose **Find in file** action owns `Ctrl+F` and `Cmd+F` application-wide, with its own toolbar button, case, whole-word, and regular-expression options. Plain-text and Markdown previews keep the fork's find bar, which now opens only from the search control in the preview header.

Anyone who searched code or text previews from the keyboard is affected. A custom binding saved for `document.find` in the keyboard shortcut settings applies to no command.

## Migration

1. In a code file, press `Ctrl+F` (`Cmd+F`) or use the viewer's search control; the CodeMirror search panel opens.
2. In a plain-text or Markdown preview, click the search control in the preview header to open the find bar. `Enter` and `Shift+Enter` step through matches and `Escape` closes, as before.
3. If the keyboard shortcut settings list a customized binding for `document.find`, remove it; no command takes its place.
4. Confirm each path: `Ctrl+F` opens the CodeMirror panel in a `.ts` file and leaves a `.txt` preview unchanged, where the header control opens the find bar instead.
