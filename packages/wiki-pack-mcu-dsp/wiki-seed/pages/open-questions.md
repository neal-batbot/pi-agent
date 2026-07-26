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

### 术语表仍是结构化语料

`model_corpus/glossary.jsonl`（838 条记录）参与语料修订版本的哈希计算，也可以由 Agent
直接读取和搜索。它目前仍是 JSONL，而不是面向读者组织的 Wiki 页面。

本 Wiki 的 [glossary](glossary) 页承载常用定义；其余术语会在真实问题触发时按需整理。

### 跨系列兼容性没有记录

语料里没有任何一处明确陈述"某系列的资料适用于另一系列"。因此目前所有跨系列结论都
只能判为未解决。这不等于器件不兼容，只等于证据不存在。

### 系列页只覆盖订货型号

7 个系列页都只记录了订货型号清单。电气参数、寄存器行为、SDK API 都还没有页面。
这是种子的设计意图，不是遗漏——这些内容会在有人问到时按需生长。

## Sources

- `model_corpus/SCHEMA.md`
