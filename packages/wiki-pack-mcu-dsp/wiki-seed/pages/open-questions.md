---
pageId: open-questions
title: 矛盾与未解决问题
template: open-questions
corpusRevision: sha256:8bd5daf9a0c9c8486ec919eab7a8f559e7ef6e763e66af905a1a280f0bf8e0c9
reviewScopes: [family-ns800rt]
sources: [model_corpus/SCHEMA.md]
updatedAt: 2026-07-25T00:00:00.000Z
status: seed
---

## Overview

已知但尚未解决的问题登记。把它们写下来，是为了让"我们还不知道"成为可见的状态，
而不是让下一个人重新踩一遍。

权威资料互相冲突时，本平台不替用户挑一个——两边都展示，冲突记在这里。

## Questions

### 术语表未进入检索索引

`model_corpus/glossary.jsonl`（838 条记录）参与了语料修订版本的哈希计算，但语料构建器
没有把它写进 `mcu_index.sqlite`，因此 `search_evidence` 触达不到术语定义。

当前的权宜办法是由本 Wiki 的 [glossary](glossary) 页承载这些定义。真正的修复是给语料
构建器加一张 `glossary` 表——那是数据仓库的独立变更，需要单独决策。

### 跨系列兼容性没有记录

语料里没有任何一处明确陈述"某系列的资料适用于另一系列"。因此目前所有跨系列结论都
只能判为未解决。这不等于器件不兼容，只等于证据不存在。

### 系列页只覆盖订货型号

7 个系列页都只记录了订货型号清单。电气参数、寄存器行为、SDK API 都还没有页面。
这是种子的设计意图，不是遗漏——这些内容会在有人问到时按需生长。

## Sources

- `model_corpus/SCHEMA.md`
