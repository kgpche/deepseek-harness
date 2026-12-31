---
kind: upgrade-guide
description: "fork 的纯文本查找栏与 workspaceFiles.find 端点已移除，由代码查看器的 Find in file 接替。"
---

# 纯文本查找栏已移除，改用代码查看器查找

[English](guide.md) | 中文

## 变更

fork 此前在纯文本与 Markdown 预览上提供查找栏，从预览头部的搜索控件打开，背后是 `workspaceFiles.find` Host 端点。

两者都已移除。普通文本与 Markdown 现在经共享的 Code 查看器渲染，其 Find in file（`Ctrl+F`，macOS 为 `Cmd+F`）搜索已加载的页面。头部搜索控件与 `find` Remote 方法不复存在。另见[侧栏文本预览需要代码查看器](../sidebar-text-preview/guide.zh.md)。

## 迁移

1. 要搜索文本文件，打开后如落在 Markdown 视图先切到 Code，再按 `Ctrl+F`（`Cmd+F`）。搜索只覆盖已加载的页面，还有后续页时面板会提示结果不全。
2. 自定义客户端若调用了 `workspaceFiles.find`，改为用 `workspaceFiles.read` 分页后在客户端内搜索，或用 `workspaceFiles.search` 按名称匹配。
3. 确认：`.txt` 文件在 Code 查看器中打开，`Ctrl+F` 打开其搜索面板，预览头部不再有搜索控件。
