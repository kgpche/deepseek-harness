---
kind: upgrade-guide
description: "document.find 快捷键命令已移除；文件内查找归代码查看器所有，纯文本查找栏从预览头部打开。"
---

# `document.find` 已移除；文件内查找归代码查看器所有

[English](guide.md) | 中文

## 变更

fork 的 `document.find` 命令曾在任何文本预览上用 `Ctrl+F`（macOS 为 `Cmd+F`）打开自己的查找栏，代码文件也包括在内，并在代码正文中绘制匹配。

该命令已不存在。代码文件现在经基于 CodeMirror 的 `ui-code-viewer` 渲染，其 **Find in file** 操作在整个应用内占用 `Ctrl+F` 与 `Cmd+F`，并自带工具栏按钮以及区分大小写、整词、正则选项。纯文本与 Markdown 预览保留 fork 的查找栏，但现在只能从预览头部的搜索控件打开。

凡是在代码或文本预览里用键盘查找的用户都会受影响。在键盘快捷键设置里为 `document.find` 保存的自定义绑定不再对应任何命令。

## 迁移

1. 在代码文件里按 `Ctrl+F`（`Cmd+F`）或使用查看器的搜索控件，CodeMirror 搜索面板随即打开。
2. 在纯文本或 Markdown 预览里，点击预览头部的搜索控件打开查找栏。`Enter` 与 `Shift+Enter` 逐个匹配移动，`Escape` 关闭，与之前相同。
3. 如果键盘快捷键设置里列有为 `document.find` 保存的自定义绑定，将其移除；没有命令接替它。
4. 逐一确认：在 `.ts` 文件里 `Ctrl+F` 打开 CodeMirror 面板；在 `.txt` 预览里它不改变任何内容，改由头部控件打开查找栏。
