---
kind: upgrade-guide
description: "The fork's plain-text find bar and its workspaceFiles.find endpoint are removed; the code viewer's Find in file replaces them."
---

# The plain-text find bar is removed; find in the code viewer

English | [中文](guide.zh.md)

## Change

The fork previously added a find bar over plain-text and Markdown previews, opened from the preview header's search control, backed by a `workspaceFiles.find` Host endpoint.

Both are removed. Ordinary text and Markdown now render through the shared Code viewer, whose Find in file (`Ctrl+F`, `Cmd+F` on macOS) searches the loaded pages. The header search control and the `find` Remote method no longer exist. See also [Sidebar text previews require the code viewer](../sidebar-text-preview/guide.md).

## Migration

1. To search a text file, open it and switch the viewer to Code if it opened in Markdown, then press `Ctrl+F` (`Cmd+F`). The search matches the pages loaded so far; a partial result notes itself while more pages load.
2. If a custom client called `workspaceFiles.find`, replace the call with `workspaceFiles.read` paging and search the text client-side, or use `workspaceFiles.search` for name matching.
3. Confirm: a `.txt` file opens in the Code viewer, `Ctrl+F` opens its search panel, and the preview header has no search control.
