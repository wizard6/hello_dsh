# dsh-context-builder 0.5.12

一个可插拔的**上下文构建器**：每条用户输入进入步骤前，按可扩展的**来源**与**规则**现场构建一份上下文。
右侧栏的「上下文构建器」面板里可以直接切换写入方式、开关总开关、调字数/段数预算，并写回本 profile 的配置。

四种写入方式（`scope`）：

- `whole`（bundle 的 `cordis.patch.yml` 里的默认）：**整场参与重建、按消息逐条套用策略，绝不合并消息、绝不改角色**。当前可见对话中的每条用户、助手、工具结果分别在原位置处理：规则返回的文本与原文完全相同就不改写任何消息（每次检查只留一条可忽略的遥测记录）；被截短的消息只替换它自己的文本，角色、消息 ID、工具调用、推理块等结构保留。默认策略 `all`（全部保留）是恒等变换，模型收到的内容与不走构建器时一致。
- `blank`（**空白重建**）：把模型能看到的整段对话换掉，**不传之前会话的任何内容**——不读来源、不跑规则，只留一条固定通知。模型只看到 system prompt + 那条通知 + 你刚发的消息；之前的消息、工具结果、压缩摘要一个都不给。
- `slot`：构建结果只是一个可原地替换的 user 节点，对话原文照旧留在 surface 上。
- `multi`（**多槽位**，0.5）：并排保留若干份各自可替换的上下文快照（槽位 / lane），每个槽位有自己的名称、来源、规则和预算；更新一个槽位只替换它自己的上一份，其他槽位和对话原文都不动。默认带两个起步槽位：`focus`（「重点回顾」，`keyword`）和 `recent`（「最近对话」，`transcript`、`wholeChars: 6000`）。

## 它做什么

- 挂载在 `agent/pre-step`（`prepend: true`），`await next()` 之后才开始。
- 只在本步领取到人类输入（`source.kind === 'user'`）时构建；工具循环的后续 step、子智能体会话（默认跳过）、`reject` 的步骤都不做整场改写或写检查记录。0.5.6 起，遥测投影仍会把本轮后续 step 新产生的模型可见消息实时追加到「模型看到的全部消息」清单（只是观测，不改上下文）。
- `slot / multi / blank` 的构建结果是一条普通 `user/message`：`source.kind = 'context-builder'`、`form = 'snapshot'`、`sections = [{name, text}]`。Chat 自动显示为「上下文注入 · context-builder」的展开行；Trajectory 可回放。`whole` 不是快照，它逐条改写当前消息（见下文）。
- `slot`：第一次构建通过 `decision.messages` 追加在用户输入之后；之后每次 `replace` 上一份（`sourceEventSeqs: [旧seq]`），始终只有一份；`digest` 相同则不写。
- `multi`：每个已配置槽位各构建一次，按配置顺序写入；第一次通过 `decision.messages` 追加，之后每次只 `replace` **该槽位自己的**上一份（`sourceEventSeqs: [旧seq]`）。内容指纹相同不写，没选到内容或构建失败时保留该槽位上一份，且不影响其他槽位（详见下面「多槽位」）。
- `whole`：见下面「whole（整场重建）」：规则默认 `all`（全部原样）；每个发生变化的节点只替换它自己（单节点 `replace`），保留原角色和非文本结构；相同文本不写，system prompt 和工具定义不动。
- `blank`：把 system prompt 之后的全部节点一次 `replace` 成一条固定通知。`buildContext` 在 `config.scope === 'blank'` 时直接返回 `renderBlank()` 的结果，**不调用任何来源、不跑任何规则**（也不读 `session`，所以这一步零 I/O）。`source.scope = 'blank'`、`source.rule = 'blank'`（`rule` 未显式配置时自动取 `blank`）、`sections` 只有一段「空白重建」。
- 所有失败（读取 surface、源、规则、写入）只记录警告并降级，不阻塞步骤；`maxChars`/`timeoutMs` 有界。

## 扩展点

插件激活后提供 `ctx.contextBuilder` 服务：

```js
// 注册来源：gather({ input, tokens, session, messages, turn, step, config, signal }) → Contribution[]
ctx.contextBuilder.registerSource('my-source', {
  async gather(ctx) {
    return [{ label: '记忆 #1', text: '...', age: 0 }]   // label 用于 sections.name，age 大者更近
  },
})

// 注册规则：select({ contributions, tokens, config, input }) → { label, text }[]
ctx.contextBuilder.registerRule('my-rule', {
  async select({ contributions, tokens, config }) { /* ... */ return [] },
})
```

来源只读、规则只选、`lib/render.js` 只格式化；写入只在 `lib/writer.js`。

## 配置（全部可选）

在 desktop profile 的 `cordis.patch.yml` 里覆盖 `id: context-builder` 的 `config`（合并式覆盖会替换整个 config，所以把想保留的字段一起写上）：

| 字段 | 默认 | 含义 |
|---|---|---|
| `enabled` | `true` | 总开关 |
| `scope` | `"slot"` | `slot` = 单槽位；`multi` = 多槽位（0.5）；`whole` = 整场逐条重建（bundle 里显式设为 `whole`）；`blank` = 空白重建（整场替换但不带任何旧内容）。当前 desktop profile 的 `cordis.patch.yml` 里这一行只有 `id / name / disabled: false`（没有 `config`），所以用的是 bundle 的 `scope: whole`。想换方式不必改文件：右侧栏面板最上面的「切换与设置」就是写这一层的。 |
| `sources` | `["session"]` | 参与本次构建的来源 id |
| `rule` | `"keyword"`（`scope: whole` 时默认 `"all"`，`scope: blank` 时默认 `"blank"`） | 选择/改写策略名：`all` 全部保留原文（恒等）；`transcript` 按 `wholeChars` / `wholeSnippetChars` / `wholeToolResults` 预算裁剪；`keyword` 只保留命中片段的文本。`blank` 下不生效。`scope: multi` 下以各槽位自己的 `rule` 为准，顶层 `rule` 只是省略了 `rule` 的槽位的继承值 |
| `maxChars` | `1200` | 选中片段的总字符预算（≥100） |
| `maxEntries` | `4` | 最多片段数 |
| `snippetChars` | `160` | 单片段截断长度（含省略号） |
| `minScore` | `1` | 关键词命中数下限 |
| `fallbackRecent` | `0` | 无命中时改为取最近 N 条；0 禁用 |
| `timeoutMs` | `3000` | 单次构建总时限 |
| `skipSubagents` | `true` | 跳过子智能体/委派会话 |
| `presets` | `[]` | 仅这些 agent preset 生效；空为全部 |
| `wholeChars` | `20000` | `whole` 选择预算型 `transcript` 时整场文本的字符预算（默认 `all` 不使用它）；`multi` 里 `rule: "transcript"` 的槽位也用它 |
| `wholeSnippetChars` | `800` | `transcript` 策略单条消息文本最多保留的字符数；`whole` 与 `transcript` 槽位都适用 |
| `wholeToolResults` | `4` | `transcript` 策略保留最近 N 条工具结果的完整文本（0 = 都不要）；`whole` 中超出或被省略的工具结果保留 `role: "tool"` 和配对信息，只替换成简短占位文本 |
| `slots` | 见下方「多槽位」 | `scope: "multi"` 的槽位列表；每项至少要 `id`，其余字段省略时继承上面的顶层值 |

未知键会在激活时报错。

## 多槽位（`scope: "multi"`，0.5）

```yaml
- id: context-builder
  name: dsh-context-builder
  config:
    enabled: true
    scope: multi
    slots:
      - id: focus
        title: 重点回顾
        rule: keyword
        sources: [session]
        maxChars: 500
        maxEntries: 2
        snippetChars: 80
      - id: archive
        title: 归档
        rule: transcript
        sources: [session]
        wholeChars: 6000
        wholeSnippetChars: 800
        wholeToolResults: 2
```

不写 `slots` 时默认是 `focus`（「重点回顾」，`keyword`，继承顶层 `maxChars` 等字段）和 `recent`（「最近对话」，`transcript`，`wholeChars: 6000`）两个槽位；顶层 `scope` 改成 `multi` 就会用它们。所有槽位字段都省略时，`maxChars` 取 `1200`、`wholeChars` 取 `20000`，所以默认两槽位的合计预算是 `1200 + 6000 = 7200` 字。

槽位字段（`slots[i]`）：

| 字段 | 必填 | 含义 |
|---|---|---|
| `id` | 是 | 槽位标识，匹配 `[A-Za-z0-9][A-Za-z0-9_-]{0,31}`，在列表内唯一；快照的 `source.slotId` 和遥测的键都用它。面板里不可改 |
| `title` | 否 | 给人看的名称，默认等于 `id`；单行、去首尾空白后 1–80 字。会写进快照开头和面板卡片 |
| `sources` | 否 | 该槽位用哪些来源 id，默认继承顶层 `sources`；不允许重复项 |
| `rule` | 否 | 该槽位的选择规则，默认继承顶层 `rule`（顶层是 `blank` 时退到 `keyword`）；不能是 `"blank"`，必须是已注册的规则 |
| `maxChars` / `maxEntries` / `snippetChars` / `minScore` / `fallbackRecent` | 否 | 继承顶层值，下限同顶层（`maxChars ≥ 100`、`maxEntries ≥ 1`、`snippetChars ≥ 20`、`minScore` 为非负有限数、`fallbackRecent ≥ 0`）。主要给 `keyword` 规则用 |
| `wholeChars` / `wholeSnippetChars` / `wholeToolResults` | 否 | 继承顶层值，下限同顶层（`wholeChars ≥ 100`、`wholeSnippetChars ≥ 20`、`wholeToolResults ≥ 0`）。给 `transcript` 规则用 |

校验（`lib/config.js`）：`slots` 必须是最多 **8** 个槽位的数组；`scope: "multi"` 时至少 1 个；`id` 不得重复；槽位里的未知键直接报错。

一次用户输入时的行为（`lib/multi.js`）：

1. `findOwnNodes()` 从 surface 末尾向前找出所有本插件节点，按 `source.slotId` 归到各槽位；**只认 `source.scope === 'multi'` 且 `slotId` 仍在当前配置里的节点**。不在当前配置里的旧节点（删掉的槽位，或 `slot` / `whole` / `blank` 留下的旧快照）当场替换成一行墓碑（`source.retired: true`）；同一槽位多出来的旧重复节点也替换成该槽位的墓碑。
2. 按 `slots` 顺序为每个槽位构建：有效配置 = `{ ...顶层config, ...该槽位字段 }`，并带上 `scope: 'multi'` 和槽位身份。每个槽位看到的 `messages` 都是本步原来的 `decision.messages`，**看不到同一轮更早写入的其他槽位快照**，所以槽位之间互不喂料。
3. 写入：没有旧节点 → 通过 `decision.messages` 追加（`mode: 'append'`）；有旧节点 → 只 `replace` 这个槽位自己的 `seq`（`mode: 'replace'`，`replacedSeq` = 旧 seq）；同一槽位 `digest` 没变 → 跳过。`digest` 里包含 `slotId` / `slotTitle`，两个槽位内容一样也各有各的指纹。
4. 某个槽位没选到内容（`buildContext` 返回 `null`）、来源 / 规则抛错、或写入失败时只记录警告：该槽位上一份快照保留，后面的槽位继续构建。若 `replace` 失败会退化为普通追加；追加也失败则保留原 decision（此时可能出现重复节点，下一轮会被收成墓碑）。

其他要点：

- 靠 `keyword` 选内容的槽位读当前 surface（和 `slot` 一样，但跳过本插件自己的所有节点）；`transcript` 槽位读整条持久日志（和 `whole` 的源一样，带 `compact-checkpoint` 摘要和系统注记，跳过 `context-builder` 自己的节点，工具调用参数不进正文）。因此 `transcript` 槽位即使对话被 `whole` 类模式遮过，也还能拿到旧原文。
- 槽位的预算是 `lib/config.js` 的 `slotBudget()`：`transcript` 槽位按 `wholeChars`，其他按 `maxChars`。`publicConfig(config).budget` 在 `multi` 下是**所有已配置槽位预算之和**，面板圆环显示「各槽位生效快照字数之和 / 合计预算」；每个槽位卡片上另有自己的「字数 / 预算」条和百分比。
- 槽位快照文本开头单独写明了「这是为『title』槽位重建的上下文；只替换本槽位上一份，其他槽位和对话原文仍在视野里」。标题进入 `<system-reminder>` 前会转义闭合标签，防注入。
- 遥测（v4 起；现为 `stateVersion: 6`）：`config.slots` 带规范化后的槽位配置（每个槽位都补齐了继承值），状态新增 `slots`（按槽位 id 映射到当前生效快照），历史记录多了 `slotId` / `slotTitle`。`state.slot` 仍保留为「最近一次构建」（兼容单槽位视图）。墓碑不计入构建次数；退役的是某槽位当前生效节点时，该槽位从 `slots` 里移除；写入非 `multi` 快照会清空 `slots` 映射。
- 从 `multi` 切回 `slot` / `whole` / `blank`：`blank` 会直接替换掉 system prompt 之后的全部 surface；`whole` 逐条处理原对话，并把不再适用的槽位快照单独替换为无模型文本的 retired 节点（其余原消息保留角色），`slot` 会把最新的本插件节点当作 `previous` 换成单槽位快照，其余节点收成墓碑。旧多槽位节点在下一次构建时都不会继续生效。
- 目前槽位只能通过 `slots` 配置或面板添加 / 删除，没有按轮次或条件动态启停某个槽位的能力；`enabled: false` 是全局开关。

## 0.1 内置

- **来源 `session`**：槽位模式读当前 surface（`session.surface.nodes` + `readEvents()`）里的会话片段；`multi` 的 `transcript` 槽位读持久日志并带 `compact-checkpoint` 摘要与系统注记。
  `scope: whole` 时读**当前 surface 的全部消息**（没有 600 条窗口截断），每条用户消息（含系统注入，原文不改）和助手/工具结果的文本块各是一个带 `seq` 的贡献项。非文本块（Tool-call、reasoning、image…）不进文本贡献，但逐条改写时会原样挂回所属消息。
- **规则 `keyword`**：从输入抽 ASCII 词 / 中文 2-gram / 反引号内容 / `@` 引用（去停用词），按命中数打分，同分取较新；再按 `maxEntries`、`snippetChars`、`maxChars` 截断。
- **规则 `all`**（`whole` 的默认，0.5.1）：把所有贡献按原顺序、原文本（包括空白）全部返回，不受预算限制；因为每条返回文本都与 standing message 完全相同，writer 不产生任何消息写入。
- **规则 `transcript`**（`multi` 槽位仍默认用它，`whole` 里可显式选择）：在被读取的贡献集合上以最新 `checkpoint` 为锚，从最新往回保留消息直到 `wholeChars` 用完；每条截到 `wholeSnippetChars`；工具结果最多 `wholeToolResults` 条；原文在 caps 内时逐字节原样返回，超出才截短。快照视图（multi）仍输出固定开头 → 摘要 → 消息 → 末尾省略计数说明；`whole` 不渲染这些说明文字，只把带 `seq` 的返回项交给逐条 writer。

## whole（整场重建）

“整场”指的是**重建的作用范围覆盖模型当前能看到的整段对话**，不是“把整段对话合并成一条消息”，也不等于“每条都会真的被改写”。每次人类输入时（`agent/pre-step`），插件把当前 surface 当作输入，由策略逐条决定文本；结果：

```text
system prompt / developer 工具定义          ← 永远不动
每条原有消息（用户 / 助手 / 工具结果…）       ← 留在原位置，各自独立，角色不变
   ├─ 策略返回的文本 === 原文        → 不改写消息，原消息（ID、块、source）照旧
   ├─ 策略截短/改写了文本             → 只替换这一条；同角色，保留非文本块
   └─ 策略省略了文本                  → 同角色占位提示；工具调用/结果配对结构保留
当前真实用户消息                            ← 正常追加
```

- **不合并、不改角色**：N 个被改写的节点就是 N 个单节点 `replace`（`startSeq === endSeq` 等于该节点 seq）。用户消息仍是 `user`；助手消息仍是 `assistant`，保留原 `id`、`source.kind = "model"`、reasoning、tool-call 等块；工具结果仍是 `tool`，保留 `toolCallId`、source、turn/step，只改 `message.content`。
- **全部保留时逐字节不变**：默认 `rule: "all"` 不读预算，不改大小写、空白或换行。所有消息的文本都等于 standing text 时，`agent/pre-step` 不追加任何替换事件，只追加一条可忽略的 `plugin:context-builder/check` 记录（不进 surface / 模型请求），再由循环追加当前真实用户消息；`deriveMessages()` 与原对话逐项相同。即使显式选 `transcript`，只要 caps 都够、没有内容被裁剪，也同样不写消息。
- **策略才决定实际改动**：`all` 恒等；`transcript` 从当前可见消息的最新往回保留到 `wholeChars` 用完，每条文本截到 `wholeSnippetChars`，最多保留 `wholeToolResults` 条工具结果的完整文本。没得到的文本变成 `OMITTED_TEXT`（同角色占位）；被截短的工具结果/助手仍保留结构块。`keyword` 等自定义规则同理：返回某条 `seq` 的完整原文则不动，改了文本则只替换那一条，没返回则省略其文本。
- **不再从持久日志拼 transcript**：同时只读当前 surface，已经被压缩/替换遮掉的旧事件、旧槽位快照不会重新进入请求。`compact-checkpoint` 就是一条普通 `user/message`，按它当前的文本参与；不把别处的摘要复制进某个节点。
- **DSH 的助手替换限制**：宿主拒绝 `assistant/message` 类型的 replace 事件（这类事件嵌入原始 source stream）。要改助手文本时，writer 用 `user/message` 事件装一条 `role: "assistant"` 的完整 Message：`deriveMessages()` 仍返回独立的 assistant 角色消息，带原 ID/来源/块。这是事件信封层的实现细节，不是把助手并入用户消息。
- **来源标记**：改写后的用户/助手在 `source.contextBuilder` 嵌套字段记录 `{ scope:"whole", rebuilt:true, originalRole, originalSeq, rule, digest }`，保留原本的 `source.kind`，所以人类消息仍显示为用户消息。`tool/result` 的宿主约束只允许改 content，不能加标记。旧原型把工具结果包在 `user/message` 里时，恢复会继续使用 `user/message` 信封承载 `role:"tool"` 的完整消息（宿主只允许 `tool/result` 替换另一个 `tool/result`）。
- **旧原型迁移**：0.4–0.5 的中间原型曾把助手/工具节点写成 `context-builder` user 快照并记录 `originalSeq`/`originalRole`。新版本首次整场构建时从持久日志取回原事件，按上述正确角色和完整原文重建节点；若找不到原事件则只保留旧节点，不会销毁当前上下文。
- **旧版“合并成一条”的 whole 快照**：0.5.1 之前的 `whole` 曾用一条 `user/message` 替换系统提示词后的全部节点。新版本会识别这种 `scope:"whole"` 快照并原样保留，不会把它当作普通槽位删掉；但已经合并掉的逐消息结构不能从这个节点本身拆回来（原文只在持久日志里，且一次展开可能有上千条，直接恢复会突然把上下文撑爆）。要看到逐条 `whole` 的效果，请在新会话里使用；该保护只影响升级前已经写过旧快照的会话。
- **提示缓存**：文本未变的消息节点完全不动，seq 和 ID 都不变；只有实际改写的那条产生新 seq 的 `replace`。
- **检查记录**：每次整场构建的正常结束（包括全部原样保留、零消息写入的那次）都会通过宿主的 `appendPluginRecord` 追加一条 `plugin:context-builder/check`。它带 `ignorable: true`、没有 `surfaceOp`，不属于模型消息，不改变 seq 以外的任何上下文结构；载荷是 `rule / digest / rewritten / kept / omitted / retired` 等计数和下面的全部消息清单。面板用 `wholeChecks` 区分「检查过但没改写」和「从未运行」，用 `wholeRewrites` 累计改写数（包括不带 `source.contextBuilder` 标记的 `tool/result`）。
- **全部消息清单**：检查记录的 `messages` 按模型可见顺序列出这一次的每一条消息，不因“没有改写”而省略。`system` / `developer` 消息标为固定未动，`user` / `assistant` / `tool` 消息分别标为 `kept`、`rewritten` 或 `omitted`（只有工具调用、没有文本的 assistant 也保留一行），最后一条是本轮 `incoming` 用户输入。每行带 `role / kind / status / chars / preview / turn`；`turn` 是原消息所在的 DSH 轮次：有 `turn` 的事件直接用，`user/message` 等没有该字段的事件由日志里的 `turn/start` 推算，整场改写产生的替代事件通过 `contextBuilder.originalSeq` 继承原消息的轮次（原事件在窗口之外时会回读日志）。`preview` 最多 160 字，完整正文仍在原消息事件和模型上下文里。
- **本轮实时追加**（0.5.6，`stateVersion: 6`）：检查和整场改写仍只在人类输入时发生，但投影（`lib/telemetry.js` 的 `reduceTelemetry`）会在最后一次整场检查之后随日志事件把本轮新产生的 `assistant/message`、`tool/result`、运行时注入的 `user/message`（如 `time-context`，`kind` 仍归为 `note`）以及 `system` / `developer` 消息追加到 `lastWhole.messages`，`status: 'live'`（中文「本轮新增」），`turn` 优先取事件自带的 `turn`，没有则用当前 `state.turns`。本轮人类输入的 `user/message` 事件只为检查记录里的 `incoming` 行补上 `seq`，不会重复追加；`source.contextBuilder.scope === 'whole'` 的改写副本和 `surfaceOp` 为 replace 的事件不追加。因此本轮助手回复、工具调用与工具结果、后续运行时注入会逐步出现在所属轮次分组里，不用等下一次输入；下一次人类输入的完整检查记录会重置清单并把这些行重新标为 `kept / rewritten / omitted`。这只是投影层观测，不增加整场重建次数，也不改写模型上下文。
- **首轮与空选择的检查记录**（0.5.12）：`buildContext` 返回 `null`（没有可选贡献，或规则没有选中任何消息）时不再直接漏掉整场检查。`planWhole` 支持 `inspectOnly`：把当前 standing surface 逐条列为 `kept`（`system` / `developer` 仍为 `fixed`），但不生成任何替换、也不退役旧节点；新会话第一轮因此会写下检查记录（本轮用户输入行会带 `incoming` 状态），随后 DSH 才追加的 `system/message` 会插在待定的 `incoming` 行之前，保持模型可见顺序；之后同轮的 assistant / tool / 运行时注入按事件顺序实时追加。规则一个都没选中时同样只记录 kept 清单，不改写任何消息。之前已经创建、首轮没有检查记录的旧会话，下一条用户消息会产生完整的检查记录。
- **消息卡片的显示**（0.5.5）：面板的「模型看到的全部消息」把清单渲染成 Message 格式的卡片：左边线和字首标记 + 角色名按消息类型着色（`system` 紫、`developer` 粉、`user` 蓝、`assistant` 绿、`tool` 琥珀、`note` 青、`incoming` 玫红、`builder` 灰，未知类型有中性回退色），头部还有状态徽标、事件号与字数，正文保持原文换行；`chars` 比 `preview` 长时预览末尾有省略号，提示正文还没显示完。卡片按 `turn` 分到「第 N 轮」组，每轮标题可折叠；旧检查记录没有 `turn` 时按人类输入 / incoming 消息边界回退成 1、2、3… 组。可按「类型」和「状态」两个维度筛选，两个维度取交集，各自的数量按另一个维度的筛选结果联动；显示「显示 x / y 条」、无结果说明和「清除筛选」按钮。类型筛选里的「用户（含本轮）」把历史用户消息和本轮 `incoming` 一起显示，另有「本轮用户输入」作为只筛当前输入的快捷项。筛选按钮有 24px 的点击高度、`aria-pressed` 和带「类型 / 状态」前缀的可访问名称。列表仍按 12 条一批在动画帧里渐进渲染，组标题的条数是筛选后的完整条数。
- **正文的内容感知渲染**（0.5.7）：卡片正文不再直接铺原始 Markdown。`assistant` 等文本按安全 Markdown 子集渲染（标题、加粗 / 斜体 / 删除线、行内代码、列表、引用、分隔线、链接），围栏代码块渲染成独立的等宽代码框；形如对象 / 数组的 JSON 预览（`chars` 比 `preview` 长或改写到一半也可）会 pretty-print 并做键 / 字符串 / 数字 / 字面量着色，解析不了的截断 JSON 退回代码框源码。`<system-reminder>`、`<path>` 之类的字面标签只做低对比度 code 样式，**不会**当 HTML 执行；只有 `http(s)` URL 会变成带 `target="_blank" rel="noreferrer noopener"` 的链接。全部节点都是 React 文本 / 元素，没有 `innerHTML`；截断的 Markdown / 代码围栏也能降级显示，不会吞文字。
- **按需展开全文**（0.5.8）：投影里的 `preview` 仍保持 160 字的紧凑上限，检查记录不复制全文；被截断的卡片（`chars > preview.length` 且有 `seq`）底部出现「展开全文（共 N 字）」。点击后 Panel 调 `GET /__context-builder/message?sessionId=…&seq=…`，Host 从当前 live session 的该消息事件取完整 `displayText` 并返回 `{ ok:true, version:1, seq, chars, text }`；拿到后整条正文按同一套 Markdown / JSON / 代码块渲染器展示，可「收起全文」回到预览，成功结果按行缓存。请求中显示加载态；失败显示错误文字和「重试」。只读取模型可见文本（不含 reasoning 等非文本块），也不改变真实上下文。下一次整场检查/换会话时组件重建，展开状态重置。
- **轮次手风琴**（0.5.9）：各轮次是**单开手风琴**而不是各自独立展开——默认只展开最新一轮（有筛选时跟随最新一个匹配轮），点开另一轮会自动收起当前轮，再点已展开的轮可全部收起。打开一轮后只渲染这一轮的卡片，并仍按该轮的行数分批渐进渲染；其余轮的标题、筛选后的条数、`aria-expanded` 始终可见。筛选掉当前展开轮时会落到最新的匹配轮；不会改动类型 / 状态筛选或展开全文的状态。
- 写入实现：`lib/surface.js` 的 `wholeTarget()` 把当前节点解释为带角色的目标，`planWhole()` 用 `buildContext()` 返回的 `pieces`（只含当前 seq 的可写文本项）比对 standing text 并生成清单；`lib/writer.js` 的 `writeWhole()` 逐个 `append`。`lib/rules/all.js` 是 `all` 策略。
- 旧的单槽位逻辑（`findOwnNodes` / `retireStale` / digest 跳过）仍在，`scope: slot` 时用。
- `scope: multi` 走同一条 `agent/pre-step`，只是把构建委托给 `lib/multi.js`。

## blank 模式（空白重建）

在 profile 的 `cordis.patch.yml` 里覆盖插件的 `config` 即可切过来（合并式覆盖会替换整个 config，所以把想保留的字段一起写上）：

```yaml
- id: context-builder
  name: dsh-context-builder
  config:
    enabled: true
    scope: blank
```

- 写入：和 `whole` 走同一个 `writeWhole()`——一次 `replace` 顶掉 system prompt 之后的全部 surface。
- 内容：**不调用任何来源、不跑任何规则、不读会话日志**。`buildContext()` 一进来就 `return renderBlank(...)`，
  快照只有一段固定文案（`[空白重建] 这次没有带上之前对话的任何内容…`），`source.rule = 'blank'`、`source.scope = 'blank'`。
- 模型看到的是：system prompt + 这一条通知 + 你刚发的那句话。之前的用户/助手消息、工具结果、压缩摘要，一个都不传。
- 字数为 270 左右（固定），没有预算可比；面板因此不显示百分比与字数上限。
- 回放实测（本会话，surface 172 节点）：`replace 5194→5691`，`sourceEventSeqs` 171 条，
  `deriveMessages()` → `[system, context-builder(通知), user(新输入)]`。
- 取舍：每轮完全无记忆，模型无法引用之前说过的任何东西；适合「重新开始」或测试零上下文表现。

## 单槽位查找（重要）

槽位节点在 surface 上的位置会漂移：一次长会话里它可能停在很靠前的位置（本会话实测停在索引 111，而尾部已在 513）。
因此 `lib/writer.js` 的 `findOwnNodes()` 会**从 surface 末尾向前扫描整条 surface**（用 `session.eventAt(seq)`，
缺失时回退到单事件 `readEvents(seq, seq+1)`），绝不用「最近 N 条」的有界窗口——那样会找不到旧槽位而追加出第二份。

若 surface 上已经存在多份（旧版本遗留的重复），每次构建会先把更旧的每一份**原地替换成一行墓碑**
（`source.retired: true`，文本以 `(context-builder: an older context snapshot stood here…` 开头），再把最新的那份替换成本次构建结果。
墓碑不再算作槽位（`findOwnNodes` 跳过它们，遥测投影也不把它们计为构建）。

## 已知边界（0.1）

- Chat 不刷新已追加的那一行（node 定义只接受 `append` 面事件）；模型看到的是新内容，可在 Trajectory 查看。
- `replace` 后到下一次 usage 回报之间，UI 占用条估算略偏高（没有 shadow-price 事件）。
- `request/header` 会因 replace 记 `series`（与压缩后相同）。
- 不调模型、不访问网络；来源与规则都是确定性纯读。

## 测试

```powershell
node test/pure.test.mjs
node test/control.test.mjs
node test/client.test.mjs
$env:ELECTRON_RUN_AS_NODE='1'; & "C:\Users\shado\AppData\Local\Programs\DeepSeek Harness\DeepSeek Harness.exe" test/session.test.mjs
```

四个文件目前共 **95** 项：`pure.test.mjs` 21 项（配置、规则、渲染、遥测的纯函数，含本轮实时追加）、`control.test.mjs` 14 项（路由校验、控制处理器、完整消息读取、注册）、`client.test.mjs` 26 项（面板渲染、多槽位编辑器、单开手风琴的轮次分组 / 筛选消息列表、「本轮新增」状态、Markdown / JSON / 代码块渲染，以及展开全文的加载 / 缓存 / 重试）、`session.test.mjs` 34 项（对真实 DSH Session 的端到端写入，含多槽位、角色保持、默认全保留恒等、旧快照兼容、逐消息轮次归属、行内实时更新、新会话首轮检查与空选择只记录）。
`session.test.mjs` 必须在 DSH 的 Electron 运行时里跑，并依赖已安装的 `@deepseek-ai/dsh-*` 包；其余三个在普通 Node 下即可。`node --test` 在受限环境里可能因无法派生子进程而报 `EPERM`，直接 `node test/<文件>.mjs` 等效。

`test/client.test.mjs` 用桩 React 把 `client.js` 的组件当普通函数调用，覆盖三种投影状态（无投影 / 空槽 / 有数据）、
tab 类型与四个 seat 的注册、header 按钮的开合逻辑，以及多槽位卡片渲染、添加 / 删除 / 改名 / 改规则 / 改预算的编辑动作——不是视觉检查。

## 遥测面板（Client 半部）

`client.js` 在右侧栏加了一个 tab 类型 `context-builder`（`ctx.sidebarRightTabs.register` +
`sidebar.right.pane.tab` / `.title` 两个 seat），并在会话 header 的
`conversation.session.header.utilities` 放了一个入口按钮（点一下打开 / 再点收起）。
右侧栏引导页里也有「上下文构建器」入口。

打开方式：会话右上角那一排工具按钮里的「上下文面板」，或右侧栏展开后选「上下文构建器」。

面板面向普通读者写文案（不出现 SEQ / DIGEST 这类代号）。数据全部来自宿主投影
`contextBuilder`（`lib/telemetry.js`，`wire.view` 即整个状态）：

| 面板上的字 | 数据 | 意思 |
|---|---|---|
| 环形表「预算占用」 | `slot.chars / config.maxChars` | 这份上下文占字符预算的比例；`multi` 下是各槽位生效快照字数之和 / `config.budget`（所有槽位预算之和），`whole` 下分母是 `wholeChars`，`blank` 下不显示百分比 |
| 已构建 | `builds` | 这个会话重建了几次上下文 |
| 你的消息 | `inputs` | 你发了多少条消息 |
| 原地替换 | `replaces` | 新的一份顶掉旧的那份 |
| 新写入 | `appends` | 没有顶替任何一份，直接写在对话末尾 |
| 现在生效的那份上下文 | `slot` | 「第 N 号事件」= `seq`；「内容指纹」= `digest`；「已替换旧版 / 新写入」= `mode`；「顶替了第 M 号事件」= `replacedSeq`；「836 / 1200 字」= `chars` |
| ↳ `blank` 时 |  | 圆环显示「— / 已清空」+ 一行解释；字数写成「共 N 字」（无预算分母）；模式徽标是「已清空重建」；配置区只列「写入方式 = 空白重建 / 交给模型 = 只有你的新消息 / 从哪里找 = 不读任何来源」，不显示字数上限、最多几段 |
| 这次给了模型什么 | `slot.sections[]` | 每段的 `name`（如「用户 #15」「工具结果 pwsh」）、字符数、原文预览。默认折叠，标题行仍显示段数 |
| ↳ `multi` 时 | `slots` | 上面两行换成「生效中的槽位」面板：按配置顺序每个槽位一张卡片（标题 + id、内容指纹、原地替换 / 新写入、字数 / 该槽位预算、顶替了第几号事件或首次写入、该槽位的片段列表）；还没构建过的槽位显示「等待首次构建」。圆环、构建记录和配置区也跟着变，详见下文 |
| ↳ `whole` 时 | `wholeChecks` / `wholeRewrites` / `lastWhole` | 整场重建没有单一快照：`slot` 为 `null` 不再代表“没运行”。面板单独显示「整场重建」概览和每次检查的改写/保留/省略计数；零改写时标题行是「已检查 · 未改写原文」，有改写时是「已改写 N 条消息」，并在「改写记录」里逐条列出被改写的消息。`wholeChecks` 来自每次整场检查写入的 `plugin:context-builder/check` 可忽略记录，`wholeRewrites` 累计实际变更的消息数（截短、改写或替换为省略占位，包括工具结果）。`lastWhole.messages` 是本次全部模型可见消息的清单（含 `preview` / `chars` / 角色 / 状态 / 轮次），「模型看到的全部消息」折叠块即使零改写也完整列出所有行：彩色 Message 卡片、单开手风琴的轮次分组、类型 / 状态筛选 |
| 构建记录 | `history[]` | 最近 24 次构建的柱状条（橙 = 替换，蓝 = 新写入，最右高亮为当前） |
| 当前设置 | `config` | 怎么挑（规则）、从哪里找（来源）、字数上限、最多几段、每段最多几字 |

面板上的**每一块**都可以折叠：切换与设置、这个面板在说什么、用量总览（预算环 + 统计）、现在生效的那份上下文、
这次给了模型什么、构建记录、当前设置，以及两种空态面板。标题行本身就是按钮（`aria-expanded` / `aria-controls`），
默认为折叠；折起来只留标题和一行摘要（例如「50%」「第 N 号事件」「已开启 / 已关闭」「N 段」），展开后才渲染内容
（收起时不进 DOM）。
所有标题行共用同一套样式（`cb-phead cb-foldhead`）：「这个面板在说什么？」也用同一个 `foldSection` / `foldHead` 渲染，不再有自己的
胶囊按钮样式（旧的 `cb-help-toggle` 已删除）；展开后的正文用和别处提示文字相同的字号与次级颜色。

标题栏下方右侧的「全部展开 / 全部收起」（`cb-fold-all`）一键开合当前可见的全部块；只要有任何一块开着就显示「全部收起」。
每块的展开状态按 id（`controls` / `help` / `core` / `slot` / `slots` / `sections` / `history` / `config` / `empty`；`multi` 不用 `slot` 和 `sections`，改用 `slots`，`history` 的说明文字也换成多槽位版本）记在
当前页面的 localStorage：键 `dsh-context-builder.open-panels`，值是 JSON（如 `{"sections":true}`），重新打开面板仍保持。
旧版只记「这次给了模型什么」的键 `dsh-context-builder.sections-open`（`'1'` = 展开）在新键不存在时会自动沿用。
存储不可用时静默退回默认全部折叠。
配置里的 rule / sources 是已知 id 时显示中文说法（`keyword` → 关键词打分，`session` → 会话记录）；
未知 id（其他插件注册的）原样显示。

投影是一个纯同步 fold（`turn/start` + `inputs` 计数；`slot/multi/blank` 的 `user/message` 快照；`whole` 改写后带 `source.contextBuilder.scope === 'whole'` 的用户/助手消息；以及每次整场检查的可忽略插件记录都记账），
只含普通 JSON，`stateVersion: 6`、`wire.summary: false`；同一个日志重放得到同一个值。
版本变更：1→2 是 config 增了 `scope` / `budget`、slot 增了 `scope` / `superseded`（被顶掉的消息条数 = `sourceEventSeqs.length`）；
2→3 是新增 `scope: blank` —— 此时 `config.budget = 0`（不做预算衡量），`slot.scope` 可为 `'blank'`；
3→4 是新增 `scope: multi` —— `config.slots` 是规范化槽位列表、`config.budget` 是合计预算，状态多了按槽位 id 索引的 `slots` 映射，构建记录多了 `slotId` / `slotTitle`；
4→5 是整场重建每次检查都追加 `WHOLE_CHECK_EVENT`（`plugin:context-builder/check`）可忽略记录，状态新增 `wholeChecks` / `wholeRewrites` / `lastWhole`。旧的无记录整场日志在第一条 v5 记录到来时会按现有的整场输入回溯检查次数。
5→6 是整场模式的 `lastWhole.messages` 新增 `status: 'live'` 的行内追加（见上文「本轮实时追加」）；5 版的投影缓存会自动失效并重放日志。0.5.5 已在 `lastWhole.messages[i]` 上增加可选的 `turn`；没有 `turn` 的旧记录仍由客户端回退分组。`pure.test.mjs` 的遥测归一化会保留正整数的 `turn` 并丢弃非法值。
投影不可用（或还没收到第一帧）时，面板显示「等待数据」空态，不会崩；还没有当前模式的构建证据时显示「还没构建过」。整场模式下只要检查过就会显示「已检查 · 未改写原文」或「已改写 N 条消息」，不会再误报为「还没构建过」。

样式只用宿主 theme token（`--dsw-alias-*`）与 `--cb-*` 局部强调色（含每种消息类型的一套固定色）；没有引入任何
Harness Client 包。

## 面板里的「切换与设置」（0.4，0.5 起支持多槽位）

面板第一块现在就是「切换与设置」——不用再改 `cordis.patch.yml` 或重启：

- **总开关**（`role="switch"`）：开 / 关。关掉后 `apply` 仍然挂载服务、投影与控制路由，只是不挂 `agent/pre-step`（不构建上下文）。
- **写入方式**：单槽位 / 多槽位 / 整场重建 / 空白重建 四个分段按钮，每个按钮下面一行说明这种方式对模型意味着什么。
  选 `blank` 时规则区只留一句「空白重建不挑任何内容」；`slot` / `whole` 给出已注册的规则下拉（`all` / `keyword` / `transcript`，`whole` 默认 `all`）；`multi` 见下一条。
- **多槽位配置**（`scope: multi` 时）：规则区变成「槽位配置」列表，每张槽位卡片上可改名称（失焦或 Enter 提交、Esc 放弃）、切换该槽位的规则、勾选来源、按规则给出对应的数字项（`keyword` 给字数上限 / 最多几段 / 每段最多几字等，`transcript` 给整份字数上限 / 每条最多几字 / 保留工具结果）；「删除」在只剩一个槽位时禁用，底部「＋ 添加槽位」最多加到 8 个，新槽位 id 自动取 `slot-N`、名称「新槽位 N」、规则 `keyword`、沿用默认槽位的来源与预算。任何一次修改都把**完整 `slots` 数组**交给 `POST /config`，成功后面板用返回的规范化配置刷新。
- **数字项**：按当前方式给出对应字段——`slot` 是字数上限 / 最多几段 / 每段最多几字，`whole` 是字数上限 / 每条最多几字 / 保留工具结果；`multi` 不在顶层给数字框，全在各槽位卡片里。
  输入框失焦或按 Enter 才提交；越界值当场标红、不发请求。

改动写回的方式：面板 `fetch` Host 的一条**受鉴权路由**，Host 侧再用 `ctx.configEditor.edit()` 落盘到 profile 的 patch 层
（不自己改文件）。这些字段都是普通（非 volatile）配置，写入会让 Loader **重启本插件**，所以新设置从**下一条用户消息**起生效——
面板的提示语就这么写；保存成功后返回的是写入后重新读到的行配置（`applyConfigPatch` 的校验先跑一遍，`configEditor` 再校验一次整份 Config）。

### 控制路由（Host 半部，`lib/control.js`）

`ctx.inject(['webServer'], …)` 注册 `kind: 'prefix'`、`path: '/__context-builder'` 的路由。**默认 `auth` 规则（required）**：
只有带着本页面已登录 Cookie 的同源 `fetch` 能到达，未登录请求得到 401；目前有 state、config 与按需读取完整消息的 message 三个端点。

| 请求 | 作用 |
|---|---|
| `GET /__context-builder/state` | `{ ok, version:1, entryId, config, raw, defaults, limits, fields, rules, writable }` —— `config` 与遥测的 `config` 同形，`raw` 是行上的原始覆盖（面板只读它来判断要不要写） |
| `POST /__context-builder/config` | 体 `{ "patch": { ... } }`，只接受 `enabled / scope / rule / slots / maxChars / maxEntries / snippetChars / wholeChars / wholeSnippetChars / wholeToolResults`；返回 `{ ok:true, config, raw }` 或 `{ ok:false, code, message, field? }`（HTTP 仍为 200；坏 JSON 为 400） |
| `GET /__context-builder/message?sessionId=<id>&seq=<n>` | 从 `ctx.agents.get(sessionId).session` 读取该事件（先 `eventAt`，缺失时回退 `readEvents(seq, seq+1)`），返回 `{ ok:true, version:1, seq, chars, text }`。`text` 是该消息完整的模型可见文本（`displayText`，不含 reasoning）；`user/message`、`assistant/message`、`tool/result`、`system/message`、`developer/message` 都支持。未知 session / seq / 非消息事件为 404，缺 sessionId 或 seq 非法为 400；与其他控制路由一样受默认登录鉴权保护 |

- 规则一致性：只改 `scope` 不写 `rule` 时把行上的 `rule` 覆盖删掉，让该 scope 的默认规则生效
  （`slot`→`keyword`、`whole`→`all`、`blank` 不跑规则）；`rule: 'blank'` 永不写进行覆盖；
  非 `blank` scope 指定的规则必须在已注册的规则名单里，否则 `unknown-rule`。
- 数字：`maxChars` 100–200000、`maxEntries` 1–50、`snippetChars` 20–20000、`wholeChars` 100–500000、
  `wholeSnippetChars` 20–20000、`wholeToolResults` 0–50（`FIELD_LIMITS`）；整数校验之外还要过 `resolveConfig`（`lib/config.js` 的边界是最终权威）。
- `slots`：`GET /state` 多返回 `slotLimit: { min: 1, max: 8, titleMax: 80 }`，以及 `sources`（已注册来源 id，面板用来画勾选框）与 `defaults`（新槽位模板）。`POST` 的 `slots` 必须是最多 8 项的数组，每项是对象且 `id` 为字符串；`rule` 不能是 `blank` 且必须是已注册规则，`sources` 必须是已注册来源，`title` 最多 80 字，最终整份配置再过 `resolveConfig`（唯一性、id 格式、继承后的数字范围等在那里查）。保存后返回的 `config.slots` 是补齐了继承值并规范化过的槽位列表。
- 未找到 `ctx.fiber.entry` 或 `configEditor`（宿主没挂配置编辑器）时 `writable:false`，`POST` 返回 `not-writable`，面板显示一行说明。
- `applyConfigPatch({ raw, patch, rules, sources })` 是纯函数，测试直接调它。
- 面板侧：`Controls` 组件纯展示，状态全在 `Panel` 的 `useState`/`useEffect` 里（hooks 顺序不随状态分支变化）；
  `ctl.phase` 为 `idle / loading / error / ready`，`error` 态显示错误文字与「重试」按钮。
  读失败不会抛（`fetch` 不可用也走 `error` 态）。
- 控制路由与 `webServer` 一样是可选注入：没有 webServer 的 profile 只是没有面板里的控制区，构建照常。
- 开关关掉时投影照常注册、路由照常挂载（`apply` 只在挂完它们之后 `if (!config.enabled) return`）。

测试：`node test/control.test.mjs`（校验 + 处理器 + `apply` 注册，含 `slots` 的增删改、非法槽位拒绝），
`test/client.test.mjs` 覆盖读状态→改 scope→改数字→越界拒绝、总开关来回切、读失败→重试成功，以及多槽位卡片渲染与槽位编辑器的添加 / 删除 / 改名 / 改规则 / 改预算。
