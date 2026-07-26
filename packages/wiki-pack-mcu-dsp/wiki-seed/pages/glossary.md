---
pageId: glossary
title: 术语表
template: glossary
corpusRevision: sha256:8bd5daf9a0c9c8486ec919eab7a8f559e7ef6e763e66af905a1a280f0bf8e0c9
reviewScopes: [family-ns800rt]
sources: [NS800RT5049_DevKit_260713/NS800RT5049/datasheet & user_manual/NS800RT5049 用户手册_Rev1.04.md]
updatedAt: 2026-07-25T00:00:00.000Z
status: seed
---

## Overview

寄存器位访问类型与常用缩写。这些定义来自用户手册的约定章节，跨系列通用，但具体某个
寄存器位属于哪种访问类型必须回到该型号的 Reference Manual 核验。

## Terms

### 寄存器位访问类型

| 缩写 | 中文 | 含义 |
|---|---|---|
| R/W | 读/写 | 软件可以读写该位 |
| RO | 只读 | 软件只能读取该位 |
| WO | 只写 | 软件只能写入该位 |
| Res | 保留 | 保留位，必须保持复位值 |
| Once | 单次 | 该位仅可操作一次 |
| R-0 | 读恒为 0 | 该位读取返回值恒定为 0 |
| R-1 | 读恒为 1 | 该位读取返回值恒定为 1 |
| RC | 读清 | 读取该位后，该位自动清 0 |
| RS | 读置位 | 读取该位后，该位自动置 1 |
| W1S | 写 1 置位 | 软件向该位写 1 后，将该位置 1 |
| W1C | 写 1 清零 | 软件向该位写 1 后，将该位清零 |

### 模块缩写

| 缩写 | 英文 | 中文 |
|---|---|---|
| AHB | Advanced High Performance Bus | 高级高性能总线 |
| APB | Advanced Peripheral Bus | 高级外设总线 |
| CKGEN | Clock Generator | 时钟产生器 |
| ECC | Error Checking and Correction | 错误检测与纠正 |
| HIRC | High Speed Internal Clock | 高速内部振荡时钟 |
| HXT | High Speed External Crystal Oscillator | 高速外部晶振时钟 |
| IAP | In-Application Programming | 在应用编程 |
| ISP | In-System Programming | 在系统编程 |
| LRU | Least Recently Used | 最少最近使用 |

## Sources

- `NS800RT5049_DevKit_260713/NS800RT5049/datasheet & user_manual/NS800RT5049 用户手册_Rev1.04.md:1603` — 寄存器位访问类型约定
- `NS800RT5049_DevKit_260713/NS800RT5049/datasheet & user_manual/NS800RT5049 用户手册_Rev1.04.md:1607` — 模块缩写表
