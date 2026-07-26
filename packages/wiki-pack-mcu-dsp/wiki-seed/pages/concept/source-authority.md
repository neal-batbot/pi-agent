---
pageId: concept/source-authority
title: 资料权威范围
template: concept
corpusRevision: sha256:8bd5daf9a0c9c8486ec919eab7a8f559e7ef6e763e66af905a1a280f0bf8e0c9
reviewScopes: [family-ns800rt, electrical, sdk]
sources: [model_corpus/DOMAIN_PRIMER.md]
updatedAt: 2026-07-25T00:00:00.000Z
status: seed
---

## Overview

不同资料负责不同类别的事实。这不是排序偏好，是硬规则：SDK 示例比数据手册新，但它
永远没有资格推翻数据手册里的硬件限制。

| 问的是什么 | 该由谁回答 |
|---|---|
| 电压、电流、温度、功耗 | Datasheet |
| 绝对最大额定值 | Datasheet |
| 封装、引脚数、引脚定义 | Datasheet |
| 订货型号与变体 | Datasheet |
| 寄存器布局、位域、偏移 | Reference Manual |
| 外设行为、触发、中断 | Reference Manual |
| 上电、复位、校准时序 | Reference Manual |
| 推荐的应用做法 | Application Note |
| API 签名、宏、驱动行为 | 对应版本的 SDK |
| 示例代码 | 对应版本的 SDK |

### 三条不能破的规则

1. **不静默混用 Family。** `NS800RT102x` 的资料不描述 `NS800RT113x`。系列级资料只有
   在有明确兼容性证据时才能用于具体型号，而且必须说明。
2. **不静默混用 SDK 版本。** 某个 API 在一个 SDK 版本存在，对另一个版本什么都没说明。
3. **缺资料 ≠ 不支持。** 找不到就说找不到，不要推断器件没有这个能力。

### 冲突怎么处理

两个都有权威资格的资料互相矛盾时，同时展示两者、说明冲突，让用户决定。平台不替用户选。

## Sources

- `model_corpus/DOMAIN_PRIMER.md` — 文档与代码的共同命名关系
