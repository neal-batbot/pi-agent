---
pageId: concept/target-context
title: 目标上下文
template: concept
corpusRevision: sha256:8bd5daf9a0c9c8486ec919eab7a8f559e7ef6e763e66af905a1a280f0bf8e0c9
reviewScopes: [family-ns800rt]
sources: [model_corpus/DOMAIN_PRIMER.md]
updatedAt: 2026-07-25T00:00:00.000Z
status: seed
---

## Overview

回答任何具体问题之前，必须先确认**问的是哪一个器件、哪一个系列、哪一个 SDK 版本、
哪一个文档修订**。这四项合起来叫 Target Context。

检索链路固定为：

```text
型号 → 系列 → 文档类型 / SDK 版本 → 外设或章节 → 符号 / 寄存器 → 原文核验
```

### 为什么不猜

针对错误 SDK 版本给出的答案，和正确答案在文字上完全一样——直到它在硬件上出问题。
所以当某个版本轴上存在多个候选而用户没有指定时，平台的行为是**提问**，不是挑一个。

同理，当输入只匹配到系列而不是具体型号时，平台会要求用户指定型号，因为系列级资料
不能自动适用于系列内的每一个成员。

### 比较多个型号时

比较上下文里每个目标的证据分开检索、分开引用，永远不合并。两个型号的摘录不会被拼成
一条结论。

## Sources

- `model_corpus/DOMAIN_PRIMER.md` — Agent 检索约束
