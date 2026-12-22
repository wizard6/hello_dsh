/**
 * dsh-context-builder — Client half.
 *
 * A right-sidebar tab that renders a sci-fi HUD over the host projection
 * `contextBuilder`: the current single slot (or the named slots of a multi
 * build), its budget, the injected sections and the recent build history. Every value arrives from
 * `useProjection('contextBuilder')` — the client folds no events itself.
 *
 * The header chip opens the tab. The tab type is discoverable from the right
 * sidebar guide page as well.
 */
window.__ModuleLoader__.load({
  id: 'dsh-context-builder',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Dictionary namespace owned by this plugin (LocaleNamespaceMap key). */
    const NS = 'context-builder'
    /** Tab type identity: the registry `id` and the key of both slot seats. */
    const TAB_ID = 'dsh-context-builder'
    /** Tab kind used by `sidebarRight.openTab(kind)`. */
    const TAB_KIND = 'context-builder'
    /** Projection key registered by the host half (lib/telemetry.js). */
    const PROJECTION_KEY = 'contextBuilder'

    const ZH = {
      'tab.title': '上下文构建器',
      'tab.guide': '看每次回答前，模型拿到了哪些上下文',
      'trigger.title': '上下文面板',
      'head.title': '上下文构建器',
      'head.subtitle': 'CONTEXT BUILDER · v0.1',
      'status.live': '已生效',
      'status.dim': '还没构建',
      'gauge.caption': '预算占用',
      'gauge.hint': '这份上下文占字符预算的比例。预算 = 每次最多喂给模型多少字。',
      'gauge.blank': '已清空',
      'gauge.blank.hint': '空白重建模式：每次只把你刚发的这一句交给模型，之前的消息、工具结果、摘要全都不传。',
      'gauge.multi.hint': '多槽位模式：圆环统计所有已配置槽位合计占用的字符预算。每个槽位有独立预算，只替换自己的旧快照。',
      'stat.builds': '已构建',
      'stat.builds.hint': '这个会话里，上下文一共被重建了几次',
      'stat.inputs': '你的消息',
      'stat.inputs.hint': '你在这个会话里发了多少条消息',
      'stat.replaces': '原地替换',
      'stat.replaces.hint': '在原位置替换旧的那一份或那一条消息（旧的仍在日志里，不再进入请求）',
      'stat.appends': '新写入',
      'stat.appends.hint': '没有顶替任何一份，直接写在了对话末尾',
      'slot.title': '现在生效的那份上下文',
      'slots.title': '生效中的槽位',
      'slots.count': '{n} 个槽位',
      'slots.waiting': '等待首次构建',
      'slot.seq': '第 {seq} 号事件',
      'slot.mode.replace': '已替换旧版',
      'slot.mode.append': '新写入',
      'slot.mode.whole': '已整场重建',
      'slot.mode.blank': '已清空重建',
      'slot.from': '顶替了第 {seq} 号事件',
      'slot.superseded': '顶掉了 {n} 条消息',
      'slot.first': '没有顶替旧的一份',
      'slot.digest': '内容指纹',
      'slot.digest.hint': '内容的短哈希，内容变了它才变；指纹没变就不重建。',
      'slot.chars': '{used} / {max} 字',
      'slot.chars.only': '共 {used} 字',
      'sections.title': '这次给了模型什么',
      'sections.count': '{n} 段',
      'sections.hint': '下面每段都是模型这一轮能直接读到的原文摘录。段名 = 它出自哪里（谁说的、哪次工具调用）。',
      'sections.expand': '展开这段列表',
      'sections.collapse': '收起这段列表',
      'history.title': '构建记录',
      'history.empty': '还没有构建',
      'history.hint': '每根柱子是一次构建，越高字越多。橙色 = 原地替换，蓝色 = 新写入，最右高亮的是现在生效的这份。',
      'history.hint.multi': '每根柱子是一次槽位构建，越高字越多。橙色 = 原地替换，蓝色 = 新写入；高亮的是各槽位现在生效的快照。',
      'history.title.whole': '改写记录',
      'history.hint.whole': '每根柱子是一条被单独改写的消息，越高字越多。橙色 = 原地替换；未改写的消息保持原样，只出现在“全部消息”列表里。',
      'whole.title': '整场重建',
      'whole.summary.kept': '已检查 · 未改写原文',
      'whole.summary.rewritten': '已改写 {n} 条消息',
      'whole.stat.checks': '已检查',
      'whole.stat.rewrites': '已改写消息',
      'whole.last': '上次检查：改写 {rewritten} 条 · 保留 {kept} 条 · 省略 {omitted} 条',
      'whole.hint.kept': '每次你发消息，整场重建都会逐条检查当前对话。策略结果与原文相同时不改写任何消息，所以这里没有改写记录；原文、角色和顺序都保持不变。全部消息见下方列表。',
      'whole.hint.rewritten': '整场重建只替换需要改写的消息，其余消息保持不动。每条被改写的消息仍是原来的角色，留在原来的位置。',
      'whole.messages.title': '模型看到的全部消息',
      'whole.messages.count': '{n} 条消息',
      'whole.messages.hint': '按轮次分组为单开手风琴（默认展开最新一轮，点开其他轮会收起当前轮），实时列出模型在当前上下文中能看到的每条消息：正文按 Markdown、代码块与 JSON 渲染；本轮调用中新产生的助手消息、工具结果和运行时注入会直接出现在所属轮次里，不用等下一次输入。不同颜色区分消息类型，可再按类型和处理状态筛选。卡片先显示开头预览，被截断的正文可点「展开全文」从宿主读取完整原文。',
      'whole.messages.legacy': '这条检查记录来自旧版本，没有消息明细；下一次发消息后会列出全部消息。',
      'whole.messages.turn': '第 {n} 轮',
      'whole.messages.turn.other': '其他消息',
      'whole.messages.expand': '展开这一轮',
      'whole.messages.collapse': '收起这一轮',
      'whole.messages.chars': '{n} 字',
      'whole.messages.full.expand': '展开全文（共 {n} 字）',
      'whole.messages.full.collapse': '收起全文',
      'whole.messages.full.loading': '正在加载全文…',
      'whole.messages.full.error': '加载全文失败',
      'whole.messages.full.retry': '重试',
      'whole.messages.filter': '筛选消息',
      'whole.messages.filter.type': '类型',
      'whole.messages.filter.status': '状态',
      'whole.messages.filter.all': '全部',
      'whole.messages.filter.user': '用户（含本轮）',
      'whole.messages.filter.count': '显示 {shown} / {total} 条',
      'whole.messages.filter.countHint': '每行的数量会随另一项筛选一起变化。',
      'whole.messages.filter.empty': '没有符合这些筛选条件的消息。',
      'whole.messages.filter.clear': '清除筛选',
      'whole.role.user': '用户',
      'whole.role.assistant': '助手',
      'whole.role.tool': '工具结果',
      'whole.role.note': '系统注入',
      'whole.role.system': '系统消息',
      'whole.role.developer': '开发者消息',
      'whole.role.builder': '旧版上下文快照',
      'whole.role.incoming': '本轮用户输入',
      'whole.status.kept': '保留原文',
      'whole.status.rewritten': '已改写',
      'whole.status.omitted': '已省略',
      'whole.status.fixed': '未参与改写',
      'whole.status.live': '本轮新增',
      'whole.status.incoming': '新增',
      'whole.message.noText': '（无文本内容）',
      'config.title': '当前设置',
      'config.rule': '怎么挑',
      'config.rule.keyword': '关键词打分',
      'config.rule.all': '全部保留（原样）',
      'config.rule.transcript': '整份对话（按预算）',
      'config.rule.blank': '不挑（清空）',
      'config.scope': '写入方式',
      'config.scope.slot': '单槽位',
      'config.scope.multi': '多槽位',
      'config.scope.whole': '整场重建',
      'config.scope.blank': '空白重建',
      'config.slots': '槽位数量',
      'config.toolResults': '保留工具结果',
      'config.sources': '从哪里找',
      'config.sources.session': '会话记录',
      'config.sources.none': '不读任何来源',
      'config.budget': '字数上限',
      'config.entries': '最多几段',
      'config.snippet': '每段最多几字',
      'config.keep': '交给模型',
      'config.keep.blank': '只有你的新消息',
      'config.perMessage': '每条最多几字',
      'status.off': '已关闭',
      'control.title': '切换与设置',
      'control.hint': '改完立刻存进这个配置，下一条消息起生效',
      'control.enabled': '总开关',
      'control.on': '已开启',
      'control.off': '已关闭',
      'control.offHint': '总开关关着：不会构建上下文。打开后从下一条消息起恢复。',
      'control.scope': '写入方式',
      'control.scope.hint.slot': '在对话旁多放一条可替换的「上下文提醒」，原来的对话照旧保留。',
      'control.scope.hint.multi': '并排放几条独立的上下文提醒。每条只替换自己的上一份，可以分别选来源、规则和预算。',
      'control.scope.hint.whole': '逐条检查整段对话，按策略保留、截短或省略；每条仍是原来的角色和位置，不合并消息。',
      'control.scope.hint.blank': '之前说过的话、工具结果、摘要一条都不带，只发你刚写的这句。',
      'control.rule': '怎么挑',
      'control.rule.none': '空白重建不挑任何内容',
      'control.slots': '槽位配置',
      'control.slots.hint': '每个槽位有独立的来源、规则和预算；修改后下一条消息起全部生效。',
      'control.slot.title': '名称',
      'control.slot.id': '标识',
      'control.slot.add': '＋ 添加槽位',
      'control.slot.remove': '删除',
      'control.slot.newTitle': '新槽位 {n}',
      'control.slot.atLeastOne': '至少保留一个槽位。',
      'control.slot.max': '最多只能配置 {n} 个槽位。',
      'control.slot.badTitle': '名称不能为空，且不超过 {n} 字。',
      'control.slot.rule': '怎么挑',
      'control.slot.sources': '从哪里找',
      'control.saving': '保存中…',
      'control.saved': '已保存，下一条消息起生效。',
      'control.loading': '正在读取设置…',
      'control.loadFailed': '读取设置失败',
      'control.retry': '重试',
      'control.saveFailed': '保存失败',
      'control.notWritable': '当前 profile 不允许在面板里改设置（找不到配置编辑器）。',
      'help.title': '这个面板在说什么？',
      'help.p1': '每次你发一条消息，插件会从最近的对话里挑几段最相关的原文，做成一条「上下文提醒」塞给模型。这就是「上下文构建器」。',
      'help.p2': '新的提醒会原地顶掉旧的提醒——永远只有一份，不会越堆越多。上面的数字就是这份提醒的体检：多大、由哪几段组成、顶掉了谁。',
      'help.p3': '没命中关键词的那次不会重建，所以你偶尔会看到「已构建」不涨——这是正常的。',
      'help.whole.p1': '每次你发一条消息，插件逐条检查模型当前能看到的整段对话。每条消息留在原位置、仍是单独的一条，用户 / 助手 / 工具结果的角色不变，也不会合并成一条。',
      'help.whole.p2': '策略决定实际改写哪些内容：原文相同的消息完全不写；需要截短的只替换那一条的文本，它的工具调用等非文本结构原样保留；被省略的文本换成同角色的占位提示。',
      'help.whole.p3': '默认策略「全部保留」不改变任何消息，模型看到的内容与不走构建器时一样。只有显式选择按预算裁剪的策略（如「整份对话」）或别的规则时，才会真正改写。',
      'help.blank.p1': '每次你发一条消息，插件都会把模型看到的整份对话清空，只留下 system prompt + 一条固定通知 + 你刚发的这条消息。',
      'help.blank.p2': '之前说过的话、工具结果、压缩摘要，一个都不传。所以模型只看得到你这一句。',
      'help.blank.p3': '这是有意为之的模式：适合「重新开始」或测试模型在完全没有上下文时的表现。',
      'help.multi.p1': '每次你发一条消息，插件会为启用的每个槽位各构建一份上下文。每个槽位都可以有自己的来源、挑选规则和字数预算。',
      'help.multi.p2': '每个槽位永远是「一份旧提醒换一份新提醒」：更新一个槽位不会顶掉其他槽位，也不会删掉原来的对话。',
      'help.multi.p3': '如果某个槽位这一轮没挑到内容，它上一份快照会留着；内容完全没变时也不会重复写入。',
      'empty.title': '还没构建过',
      'empty.body': '发一条消息，这里会显示这次给模型准备的上下文。之后每次都会原地替换上一份，始终只保留一份。',
      'empty.body.multi': '发一条消息，这里会按槽位显示给模型准备的上下文。每个槽位从第一份开始，之后只原地替换自己的上一份。',
      'offline.title': '等待数据',
      'offline.body': '还没收到上下文构建的数据。发一条消息看看；若一直为空，确认插件已启用并重新载入页面。',
      'head.aria': '上下文构建器面板',
      'core.title': '用量总览',
      'fold.expand': '展开',
      'fold.collapse': '收起',
      'fold.expandAll': '全部展开',
      'fold.collapseAll': '全部收起',
    }

    const EN = {
      'tab.title': 'Context builder',
      'tab.guide': 'See what context the model gets before each answer',
      'trigger.title': 'Context panel',
      'head.title': 'Context builder',
      'head.subtitle': 'CONTEXT BUILDER · v0.1',
      'status.live': 'Active',
      'status.dim': 'No build yet',
      'gauge.caption': 'Budget used',
      'gauge.hint': 'Share of the character budget this context takes. The budget caps how many characters are fed to the model per step.',
      'gauge.blank': 'Cleared',
      'gauge.blank.hint': 'Blank rebuild: only the message you just sent reaches the model — no earlier message, tool result or summary.',
      'gauge.multi.hint': 'Multi-slot mode: the ring sums the character budgets used by every configured slot. Each slot has its own budget and replaces only its own previous snapshot.',
      'stat.builds': 'Built',
      'stat.builds.hint': 'How many times the context was rebuilt in this session',
      'stat.inputs': 'Your messages',
      'stat.inputs.hint': 'How many messages you sent in this session',
      'stat.replaces': 'Replaced in place',
      'stat.replaces.hint': 'Replaced an old snapshot or message at its own position (the old event stays in the log, outside the request)',
      'stat.appends': 'Written fresh',
      'stat.appends.hint': 'Written at the end of the conversation without replacing anything',
      'slot.title': 'The context in effect now',
      'slots.title': 'Active slots',
      'slots.count': '{n} slots',
      'slots.waiting': 'Waiting for its first build',
      'slot.seq': 'event #{seq}',
      'slot.mode.replace': 'replaced old',
      'slot.mode.append': 'written fresh',
      'slot.mode.whole': 'whole rebuild',
      'slot.mode.blank': 'cleared and rebuilt',
      'slot.from': 'took the place of event #{seq}',
      'slot.superseded': 'replaced {n} messages',
      'slot.first': 'nothing was replaced',
      'slot.digest': 'Fingerprint',
      'slot.digest.hint': 'A short hash of the content. It changes only when the content does; unchanged means no rebuild.',
      'slot.chars': '{used} / {max} chars',
      'slot.chars.only': '{used} chars',
      'sections.title': 'What the model got this time',
      'sections.count': '{n} parts',
      'sections.hint': 'Each part is a verbatim excerpt the model can read this turn. The name tells where it came from (who said it, which tool call).',
      'sections.expand': 'Show the list of parts',
      'sections.collapse': 'Hide the list of parts',
      'history.title': 'Build history',
      'history.empty': 'no builds yet',
      'history.hint': 'One bar per build, taller = more characters. Orange = replaced in place, blue = written fresh; the rightmost lit bar is the one in effect.',
      'history.hint.multi': 'One bar per slot build, taller = more characters. Orange = replaced in place, blue = written fresh; lit bars are the snapshots now in effect for each slot.',
      'history.title.whole': 'Rewrite history',
      'history.hint.whole': 'One bar per separately rewritten message, taller = more characters. Orange = replaced in place; untouched messages stay as they are and appear only in the full message list.',
      'whole.title': 'Whole rebuild',
      'whole.summary.kept': 'Checked · nothing rewritten',
      'whole.summary.rewritten': '{n} messages rewritten',
      'whole.stat.checks': 'Checks',
      'whole.stat.rewrites': 'Messages rewritten',
      'whole.last': 'Last check: {rewritten} rewritten · {kept} kept · {omitted} omitted',
      'whole.hint.kept': 'Every time you send a message, the whole rebuild checks the current conversation message by message. When the strategy returns the original text no message is rewritten, so there is no rewrite record; text, roles and order all stay unchanged. The full list is below.',
      'whole.hint.rewritten': 'The whole rebuild replaces only the messages whose text needs to change. Every rewritten message keeps its original role and position.',
      'whole.messages.title': 'Every message the model saw',
      'whole.messages.count': '{n} messages',
      'whole.messages.hint': 'Message cards grouped by turn as a single-open accordion (the newest turn is open by default; opening another closes the current one), updating live with every message the model can see. Bodies render Markdown, code blocks and JSON; assistant messages, tool results and runtime injections produced during this turn appear in its group without waiting for the next input. Each type has its own colour; filter further by type and by what the strategy did to it. Cards show a short preview first; truncated text can load its complete original from the host with “Show full text”.',
      'whole.messages.legacy': 'This check record came from an older version and has no message details; the next message will show the full list.',
      'whole.messages.turn': 'Turn {n}',
      'whole.messages.turn.other': 'Other messages',
      'whole.messages.expand': 'Expand this turn',
      'whole.messages.collapse': 'Collapse this turn',
      'whole.messages.chars': '{n} chars',
      'whole.messages.full.expand': 'Show full text ({n} chars)',
      'whole.messages.full.collapse': 'Collapse full text',
      'whole.messages.full.loading': 'Loading full text…',
      'whole.messages.full.error': 'Could not load the full text',
      'whole.messages.full.retry': 'Retry',
      'whole.messages.filter': 'Filter messages',
      'whole.messages.filter.type': 'Type',
      'whole.messages.filter.status': 'Status',
      'whole.messages.filter.all': 'All',
      'whole.messages.filter.user': 'User (incl. new)',
      'whole.messages.filter.count': 'Showing {shown} / {total}',
      'whole.messages.filter.countHint': 'Counts in each row respect the other active filter.',
      'whole.messages.filter.empty': 'No messages match these filters.',
      'whole.messages.filter.clear': 'Clear filters',
      'whole.role.user': 'User',
      'whole.role.assistant': 'Assistant',
      'whole.role.tool': 'Tool result',
      'whole.role.note': 'System injection',
      'whole.role.system': 'System message',
      'whole.role.developer': 'Developer message',
      'whole.role.builder': 'Legacy context snapshot',
      'whole.role.incoming': 'New user input',
      'whole.status.kept': 'kept verbatim',
      'whole.status.rewritten': 'rewritten',
      'whole.status.omitted': 'omitted',
      'whole.status.fixed': 'not editable',
      'whole.status.live': 'new this turn',
      'whole.status.incoming': 'new',
      'whole.message.noText': '(no text content)',
      'config.title': 'Current settings',
      'config.rule': 'How chosen',
      'config.rule.keyword': 'keyword score',
      'config.rule.all': 'keep everything',
      'config.rule.transcript': 'full transcript (budgeted)',
      'config.rule.blank': 'nothing (clear)',
      'config.scope': 'Write mode',
      'config.scope.slot': 'single slot',
      'config.scope.multi': 'multiple slots',
      'config.scope.whole': 'whole rebuild',
      'config.scope.blank': 'blank rebuild',
      'config.slots': 'Slot count',
      'config.toolResults': 'Tool results kept',
      'config.sources': 'Where from',
      'config.sources.session': 'session history',
      'config.sources.none': 'no source is read',
      'config.budget': 'Char cap',
      'config.entries': 'Max parts',
      'config.snippet': 'Max chars per part',
      'config.keep': 'Given to model',
      'config.keep.blank': 'your new message only',
      'config.perMessage': 'Max chars per part',
      'status.off': 'Off',
      'control.title': 'Switch & settings',
      'control.hint': 'Saves to this profile; takes effect from your next message',
      'control.enabled': 'Master switch',
      'control.on': 'On',
      'control.off': 'Off',
      'control.offHint': 'The master switch is off: no context is built. Turn it on and it resumes from your next message.',
      'control.scope': 'Write mode',
      'control.scope.hint.slot': 'Adds one replaceable context reminder beside the conversation; the original messages stay.',
      'control.scope.hint.multi': 'Keeps several independent context reminders side by side. Each replaces only its own previous snapshot and can have its own sources, rule and budget.',
      'control.scope.hint.whole': 'Checks every current conversation message. The strategy keeps, clips or omits its text; each stays a separate message with its original role and position.',
      'control.scope.hint.blank': 'Nothing earlier is passed — no message, tool result or summary; only this message reaches the model.',
      'control.rule': 'How chosen',
      'control.rule.none': 'A blank rebuild chooses nothing',
      'control.slots': 'Slot settings',
      'control.slots.hint': 'Each slot has its own sources, rule and budget. Changes apply to every slot from your next message.',
      'control.slot.title': 'Name',
      'control.slot.id': 'ID',
      'control.slot.add': '+ Add slot',
      'control.slot.remove': 'Remove',
      'control.slot.newTitle': 'New slot {n}',
      'control.slot.atLeastOne': 'At least one slot must remain.',
      'control.slot.max': 'At most {n} slots can be configured.',
      'control.slot.badTitle': 'The name must not be empty and may be at most {n} characters.',
      'control.slot.rule': 'How chosen',
      'control.slot.sources': 'Where from',
      'control.saving': 'Saving…',
      'control.saved': 'Saved. Takes effect from your next message.',
      'control.loading': 'Reading settings…',
      'control.loadFailed': 'Could not read settings',
      'control.retry': 'Retry',
      'control.saveFailed': 'Could not save',
      'control.notWritable': 'This profile does not allow editing settings from the panel (no config editor available).',
      'help.title': 'What is this panel saying?',
      'help.p1': 'Every time you send a message, the plugin picks a few of the most relevant excerpts from the recent conversation and hands them to the model as a context reminder. That is the "context builder".',
      'help.p2': 'A new reminder replaces the previous one in place — there is always exactly one, never a growing pile. The numbers above are its check-up: how big it is, which parts it holds, whom it replaced.',
      'help.p3': 'A step that matches no keyword does not rebuild, so "Built" sometimes stays flat — that is expected.',
      'help.whole.p1': 'Every time you send a message, the plugin checks every conversation message currently visible to the model, one by one. Each stays a separate message in its original position, with its user / assistant / tool role; nothing is merged.',
      'help.whole.p2': 'The strategy decides what really changes: identical text writes nothing; clipped text replaces only that message\'s text while tool calls and other non-text blocks stay; omitted text becomes a same-role placeholder.',
      'help.whole.p3': 'The default "keep everything" strategy is the identity — the model sees exactly what it would see without the builder. Text is actually rewritten only with a budgeted strategy such as "full transcript" or another rule.',
      'help.blank.p1': 'Every time you send a message, the plugin clears the whole conversation the model sees, leaving only the system prompt, one fixed notice and your new message.',
      'help.blank.p2': 'Nothing earlier is passed: no earlier message, no tool result, no summary. The model only sees this one message.',
      'help.blank.p3': 'This is deliberate: use it to start over or to test how the model behaves with no context at all.',
      'help.multi.p1': 'Every time you send a message, the plugin builds one context for each enabled slot. Every slot can carry its own sources, selection rule and character budget.',
      'help.multi.p2': 'Each slot always swaps one old reminder for one new reminder: updating a slot never replaces another slot or removes the live conversation.',
      'help.multi.p3': 'If a slot selects nothing this turn, its previous snapshot stays. Identical content is not written again.',
      'empty.title': 'Nothing built yet',
      'empty.body': 'Send a message and the context prepared for that step appears here. After that each build replaces the previous one in place — always a single slot.',
      'empty.body.multi': 'Send a message and the context prepared for each slot appears here. Every slot starts with one snapshot and then replaces only its own previous one.',
      'offline.title': 'Waiting for data',
      'offline.body': 'No context-builder data yet. Send a message; if it stays empty, confirm the plugin is enabled and reload the page.',
      'head.aria': 'Context builder panel',
      'core.title': 'At a glance',
      'fold.expand': 'Expand',
      'fold.collapse': 'Collapse',
      'fold.expandAll': 'Expand all',
      'fold.collapseAll': 'Collapse all',
    }

    /* ------------------------------------------------------------------ *
     * Styles. Theme tokens carry the surfaces, borders and text; the local
     * --cb-* variables only pick an accent out of the host palette.
     * ------------------------------------------------------------------ */
    const CSS = `
.cb-root{
  --cb-accent: var(--dsw-alias-state-success-primary, #2fbf71);
  --cb-blue: var(--dsw-alias-chart-messages, #3b82f6);
  --cb-warn: var(--dsw-alias-state-warn-primary, #e0a11a);
  --cb-line: var(--dsw-alias-border-l2, rgba(127,137,150,.3));
  --cb-track: var(--dsw-alias-border-l1, rgba(127,137,150,.18));
  position:relative;box-sizing:border-box;min-height:100%;
  padding:14px 14px 26px;display:flex;flex-direction:column;gap:10px;overflow:auto;
  font-family:var(--dsw-font-markdown-code, ui-monospace, "Cascadia Code", "SFMono-Regular", Consolas, monospace);
  font-size:12px;line-height:1.45;color:var(--dsw-alias-label-primary);
  background:
    radial-gradient(120% 70% at 50% -10%, color-mix(in srgb, var(--cb-blue) 14%, transparent), transparent 62%),
    var(--dsw-alias-bg-base);
}
.cb-root *,.cb-root *::before,.cb-root *::after{box-sizing:border-box}
.cb-root::before{
  content:"";position:absolute;inset:0;pointer-events:none;
  background-image:
    linear-gradient(to right, color-mix(in srgb, var(--cb-blue) 8%, transparent) 1px, transparent 1px),
    linear-gradient(to bottom, color-mix(in srgb, var(--cb-blue) 8%, transparent) 1px, transparent 1px);
  background-size:24px 24px;
  -webkit-mask-image:linear-gradient(180deg, rgba(0,0,0,.75), transparent 78%);
  mask-image:linear-gradient(180deg, rgba(0,0,0,.75), transparent 78%);
}
.cb-root > *{position:relative;z-index:1}

.cb-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.cb-brand{display:flex;align-items:center;gap:8px;min-width:0}
.cb-glyph{flex:none;color:var(--cb-accent)}
.cb-title{font-size:11px;letter-spacing:.24em;font-weight:700;text-transform:uppercase;white-space:nowrap}
.cb-sub{font-size:10px;letter-spacing:.06em;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.cb-live{display:inline-flex;align-items:center;gap:6px;font-size:10px;letter-spacing:.18em;text-transform:uppercase;color:var(--cb-accent);white-space:nowrap}
.cb-live.is-dim{color:var(--dsw-alias-label-tertiary)}
.cb-dot{width:6px;height:6px;border-radius:50%;background:currentColor;animation:cbPulse 2.4s ease-in-out infinite}

.cb-panel{position:relative;border:1px solid var(--cb-line);border-radius:10px;padding:11px 12px 12px;
  background:color-mix(in srgb, var(--dsw-alias-bg-layer-1) 86%, transparent)}
.cb-panel::before,.cb-panel::after{content:"";position:absolute;width:12px;height:12px;pointer-events:none;opacity:.8}
.cb-panel::before{top:-1px;left:-1px;border-top:1.5px solid var(--cb-accent);border-left:1.5px solid var(--cb-accent);border-top-left-radius:10px}
.cb-panel::after{bottom:-1px;right:-1px;border-bottom:1.5px solid var(--cb-accent);border-right:1.5px solid var(--cb-accent);border-bottom-right-radius:10px}

.cb-phead{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:9px;
  font-size:10px;letter-spacing:.2em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary)}
.cb-dim{color:var(--dsw-alias-label-tertiary);font-size:10px;letter-spacing:.06em;text-transform:none}

.cb-corerow{display:flex;align-items:center;gap:14px}
.cb-corehint{display:block}
.cb-ringwrap{position:relative;flex:none;width:96px;height:96px}
.cb-ringwrap svg{display:block}
.cb-ringticks{color:var(--cb-line)}
.cb-ringbar{transition:stroke-dashoffset .6s cubic-bezier(.2,.7,.2,1)}
.cb-ringcenter{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;pointer-events:none}
.cb-ringnum{font-size:20px;font-weight:700;letter-spacing:.02em;font-variant-numeric:tabular-nums;line-height:1.1}
.cb-ringlabel{font-size:8.5px;letter-spacing:.14em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary)}
.cb-stats{flex:1;min-width:0;display:grid;grid-template-columns:1fr 1fr;gap:8px 10px}
.cb-stat{display:flex;flex-direction:column;gap:1px;padding-left:8px;border-left:1px solid var(--cb-track)}
.cb-statv{font-size:16px;font-weight:600;font-variant-numeric:tabular-nums;line-height:1.15}
.cb-statl{font-size:10px;letter-spacing:.02em;color:var(--dsw-alias-label-tertiary)}
.cb-hint{font-size:10px;line-height:1.55;color:var(--dsw-alias-label-tertiary)}
.cb-hint b{font-weight:600;color:var(--dsw-alias-label-secondary)}

.cb-badge{font-size:9.5px;letter-spacing:.12em;padding:1px 6px;border-radius:4px;border:1px solid var(--cb-line);color:var(--dsw-alias-label-secondary);text-transform:none}
.cb-digest{font-size:10.5px;color:var(--dsw-alias-label-secondary);word-break:break-all;letter-spacing:.02em}
.cb-digest b{font-weight:600;color:var(--dsw-alias-label-tertiary);letter-spacing:.14em;font-size:9.5px;margin-right:6px}
.cb-slotrow{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:9px}
.cb-slotcards{display:flex;flex-direction:column;gap:9px}
.cb-slotcard{border:1px solid var(--cb-track);border-radius:8px;padding:8px 9px;display:flex;flex-direction:column;gap:6px;
  background:color-mix(in srgb, var(--dsw-alias-bg-layer-1) 68%, transparent)}
.cb-slotcardhead{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
.cb-slotcardtitle{font-size:11.5px;font-weight:700;color:var(--dsw-alias-label-primary)}
.cb-slotcardid{font-size:9.5px;color:var(--dsw-alias-label-tertiary);letter-spacing:.06em;margin-right:auto}
.cb-slotcard .cb-slotrow{margin-top:0}
.cb-slotcard .cb-bar{margin-top:0}
.cb-slotcardwait{font-size:10.5px;color:var(--dsw-alias-label-tertiary);padding:3px 0}
.cb-slotcardsecs{display:flex;flex-direction:column;gap:6px;margin-top:2px;padding-top:7px;border-top:1px solid var(--cb-track)}
.cb-slotcardsecs>.cb-hint{font-size:9.5px}
.cb-mode{font-size:9.5px;letter-spacing:.14em;padding:1px 6px;border-radius:4px;border:1px solid var(--cb-blue);color:var(--cb-blue)}
.cb-mode.is-replace{border-color:var(--cb-warn);color:var(--cb-warn)}
.cb-chars{font-size:10.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.cb-from{font-size:10px;color:var(--cb-warn);letter-spacing:.04em;margin-left:auto}
.cb-bar{height:5px;border-radius:3px;background:var(--cb-track);overflow:hidden;margin-top:9px}
.cb-bar i{display:block;height:100%;border-radius:3px;background:linear-gradient(90deg, var(--cb-blue), var(--cb-accent));transition:width .5s ease}

.cb-secs{display:flex;flex-direction:column;gap:10px;counter-reset:cb-sec}
/* One grid row per excerpt: decorative index and meter use its two pseudo-elements. */
.cb-sec{display:grid;grid-template-columns:auto minmax(0,1fr) auto;column-gap:8px;row-gap:4px;align-items:baseline;
  content-visibility:auto;contain-intrinsic-size:auto 43px}
.cb-sec::before{counter-increment:cb-sec;content:counter(cb-sec,decimal-leading-zero);grid-column:1;grid-row:1;
  font-size:9.5px;color:var(--cb-accent);letter-spacing:.08em}
.cb-sec::after{content:"";grid-column:1/-1;grid-row:2;height:2px;border-radius:2px;
  background:linear-gradient(to right,color-mix(in srgb,var(--cb-blue) 80%,transparent) 0 var(--cb-w,100%),transparent var(--cb-w,100%)),var(--cb-track)}
.cb-sec-name{font-size:11.5px;font-weight:600;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.cb-sec-name{grid-column:2;grid-row:1}
.cb-sec-chars{font-size:10px;color:var(--dsw-alias-label-tertiary);flex:none;font-variant-numeric:tabular-nums;grid-column:3;grid-row:1}
.cb-sec-text{font-size:10.5px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;grid-column:1/-1;grid-row:3}

/* Whole rebuild: every model-visible message as a typed message card. */
.cb-messages{display:flex;flex-direction:column;gap:9px}
.cb-mfilters{display:flex;flex-direction:column;gap:6px;border:1px solid var(--cb-track);border-radius:8px;padding:8px 9px;
  background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 72%, transparent)}
.cb-mfrow{display:flex;align-items:flex-start;gap:6px;min-width:0}
.cb-mflabel{flex:none;min-width:26px;padding-top:4px;font-size:9.5px;letter-spacing:.12em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary)}
.cb-mfchips{display:flex;flex-wrap:wrap;gap:4px;min-width:0}
.cb-mfilter{display:inline-flex;align-items:center;gap:4px;max-width:100%;min-height:24px;font:inherit;font-size:10.5px;line-height:18px;
  padding:2px 8px;border-radius:999px;border:1px solid var(--cb-line);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.cb-mfilter:hover{border-color:var(--cb-type,var(--cb-accent));color:var(--dsw-alias-label-primary)}
.cb-mfilter.is-on{border-color:var(--cb-type,var(--cb-accent));color:var(--dsw-alias-label-primary);
  background:color-mix(in srgb,var(--cb-type,var(--cb-accent)) 16%, transparent)}
.cb-mfilter:focus-visible{outline:1px solid var(--cb-accent);outline-offset:2px}
.cb-mfilter-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--cb-type,var(--cb-accent))}
.cb-mfilter-n{font-size:9.5px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.cb-mfilter.is-on .cb-mfilter-n{color:var(--dsw-alias-label-secondary)}
.cb-mfsum{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-height:16px;padding-top:1px}
.cb-mfcount{margin-right:auto;font-size:10px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.cb-mclear{display:inline-flex;align-items:center;min-height:24px;padding:0 4px;border:0;background:transparent;font:inherit;font-size:10px;line-height:18px;color:var(--dsw-alias-label-secondary);
  text-decoration:underline;text-underline-offset:2px;cursor:pointer}
.cb-mclear:hover{color:var(--cb-accent)}
.cb-mclear:focus-visible{outline:1px solid var(--cb-accent);outline-offset:2px;border-radius:3px}
.cb-mgroups{display:flex;flex-direction:column;gap:9px}
.cb-mgroup{overflow:hidden;border:1px solid var(--cb-track);border-radius:9px;
  background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 52%, transparent)}
.cb-mgroup.is-open{border-color:color-mix(in srgb,var(--cb-blue) 48%,var(--cb-track))}
.cb-mgroup.is-open>.cb-mgroup-head{background:color-mix(in srgb,var(--cb-blue) 14%, transparent)}
.cb-mgroup-head{display:flex;align-items:center;gap:7px;width:100%;padding:6px 9px;border:0;font:inherit;text-align:left;
  background:color-mix(in srgb,var(--cb-blue) 8%, transparent);color:var(--dsw-alias-label-secondary);cursor:pointer}
.cb-mgroup-head:hover{background:color-mix(in srgb,var(--cb-blue) 14%, transparent)}
.cb-mgroup-head:focus-visible{outline:1px solid var(--cb-accent);outline-offset:-2px}
.cb-mgroup-arrow{flex:none;font-size:9px;line-height:1;color:var(--dsw-alias-label-tertiary)}
.cb-mgroup-title{flex:none;white-space:nowrap;font-size:11px;font-weight:700;letter-spacing:.06em;color:var(--dsw-alias-label-primary)}
.cb-mgroup-line{flex:1;min-width:8px;height:1px;background:linear-gradient(to right,var(--cb-track),transparent)}
.cb-mgroup-count{flex:none;white-space:nowrap;font-size:10px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.cb-mgroup-body{display:flex;flex-direction:column;gap:7px;padding:8px;border-top:1px solid var(--cb-track)}
.cb-msg{--cb-type:#a9b4c4;display:grid;grid-template-columns:26px minmax(0,1fr);column-gap:8px;row-gap:4px;align-items:start;
  padding:8px 9px 8px 8px;border:1px solid color-mix(in srgb,var(--cb-type) 28%, transparent);border-left:3px solid var(--cb-type);
  border-radius:8px;background:color-mix(in srgb,var(--cb-type) 6%, var(--dsw-alias-bg-layer-1))}
.cb-msg-avatar{grid-column:1;grid-row:1 / span 2;display:flex;align-items:center;justify-content:center;flex:none;width:26px;height:26px;
  border-radius:7px;border:1px solid color-mix(in srgb,var(--cb-type) 38%, transparent);
  background:color-mix(in srgb,var(--cb-type) 16%, transparent);color:color-mix(in srgb,var(--cb-type) 70%,var(--dsw-alias-label-primary));
  font-size:11px;font-weight:700;line-height:1;user-select:none}
.cb-msg-head{grid-column:2;display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0;line-height:1.3}
.cb-msg-role{white-space:nowrap;font-size:11px;font-weight:700;letter-spacing:.02em;
  color:color-mix(in srgb,var(--cb-type) 72%,var(--dsw-alias-label-primary))}
.cb-msg-sep{font-size:10px;color:var(--dsw-alias-label-tertiary)}
.cb-msg-status{--cb-status-color:var(--dsw-alias-label-secondary);white-space:nowrap;padding:0 5px;border-radius:4px;
  border:1px solid var(--cb-status-color);color:var(--cb-status-color);font-size:9.5px;line-height:15px;letter-spacing:.04em}
.cb-msg-status.is-rewritten{--cb-status-color:var(--cb-warn)}
.cb-msg-status.is-omitted{--cb-status-color:var(--dsw-alias-state-error-primary,#e5534b)}
.cb-msg-status.is-kept{--cb-status-color:color-mix(in srgb,var(--cb-type) 62%,var(--dsw-alias-label-secondary))}
.cb-msg-status.is-fixed{--cb-status-color:var(--dsw-alias-label-tertiary)}
.cb-msg-status.is-live{--cb-status-color:var(--cb-blue)}
.cb-msg-status.is-incoming{--cb-status-color:var(--dsw-alias-state-success-primary,#2fbf71)}
.cb-msg-meta{display:inline-flex;align-items:center;gap:6px;margin-left:auto;white-space:nowrap;
  font-size:9.5px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.cb-msg-seq{opacity:.8}
.cb-msg-text{grid-column:2;min-width:0;white-space:normal;overflow-wrap:anywhere;word-break:break-word;
  font-size:11.5px;line-height:1.58;color:var(--dsw-alias-label-secondary)}
.cb-msg-text>*:first-child{margin-top:0}
.cb-msg-text>*:last-child{margin-bottom:0}
.cb-msg-text strong{font-weight:700;color:var(--dsw-alias-label-primary)}
.cb-msg-text em{font-style:italic}
.cb-msg-text del{text-decoration:line-through;text-decoration-color:var(--dsw-alias-label-tertiary)}
.cb-md-p{margin:0 0 6px;white-space:pre-wrap}
.cb-md-h{margin:6px 0 4px;font-weight:700;color:var(--dsw-alias-label-primary)}
.cb-md-h1{font-size:14px}
.cb-md-h2{font-size:13px}
.cb-md-h3,.cb-md-h4,.cb-md-h5,.cb-md-h6{font-size:12px}
.cb-md-list{display:block;margin:3px 0 6px;padding-left:19px}
.cb-md-list li{margin:1px 0;padding-left:1px;white-space:pre-wrap}
.cb-md-list li::marker{color:var(--cb-type,var(--cb-accent))}
.cb-md-quote{margin:4px 0 6px;padding:1px 0 1px 8px;border-left:2px solid color-mix(in srgb,var(--cb-type) 55%, transparent)}
.cb-md-hr{height:1px;margin:6px 0;border:0;background:var(--cb-track)}
.cb-md-inline-code{font-family:inherit;font-size:.94em;padding:0 4px;border-radius:4px;
  border:1px solid var(--cb-track);background:color-mix(in srgb,var(--cb-type,var(--cb-blue)) 11%, transparent);
  color:var(--dsw-alias-label-primary);word-break:break-word}
.cb-md-tag{font-family:inherit;font-size:.96em;color:var(--dsw-alias-label-tertiary);white-space:pre-wrap}
.cb-md-link{color:color-mix(in srgb,var(--cb-blue) 76%,var(--dsw-alias-label-primary));text-decoration:underline;
  text-underline-offset:2px;overflow-wrap:anywhere}
.cb-md-link:hover{color:var(--dsw-alias-label-primary);text-decoration-color:var(--cb-blue)}
.cb-md-code{display:block;margin:5px 0;padding:7px 9px;border:1px solid var(--cb-track);border-radius:6px;
  background:color-mix(in srgb,var(--dsw-alias-bg-base) 72%, transparent);color:var(--dsw-alias-label-primary);
  font-family:inherit;font-size:10.5px;line-height:1.55;white-space:pre;overflow-x:auto;tab-size:2}
.cb-md-code code{font-family:inherit;font-size:inherit;padding:0;border:0;background:transparent;white-space:inherit}
.cb-md-token.cb-json-key{color:color-mix(in srgb,#7cc4ff 72%,var(--dsw-alias-label-primary))}
.cb-md-token.cb-json-string{color:color-mix(in srgb,#42d7a0 70%,var(--dsw-alias-label-primary))}
.cb-md-token.cb-json-number{color:color-mix(in srgb,#f6b94a 76%,var(--dsw-alias-label-primary))}
.cb-md-token.cb-json-literal{color:color-mix(in srgb,#b69cff 78%,var(--dsw-alias-label-primary))}
.cb-msg-foot{grid-column:2;display:flex;align-items:center;justify-content:flex-end;min-width:0}
.cb-msg-fullbtn{display:inline-flex;align-items:center;justify-content:center;min-height:24px;padding:1px 8px;border-radius:6px;
  border:1px solid var(--cb-line);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:10px;
  line-height:18px;cursor:pointer}
.cb-msg-fullbtn:hover:not(:disabled){border-color:var(--cb-type,var(--cb-accent));color:var(--dsw-alias-label-primary)}
.cb-msg-fullbtn:focus-visible{outline:1px solid var(--cb-accent);outline-offset:2px}
.cb-msg-fullbtn:disabled{opacity:.55;cursor:default}
.cb-msg-fullstate{grid-column:2;min-width:0;font-size:10px;line-height:1.5;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}
.cb-msg-fullstate.is-error{color:var(--dsw-alias-state-error-primary,#e5534b)}
.cb-msg-retry{display:inline-flex;align-items:center;min-height:24px;margin-left:6px;padding:0 6px;border:1px solid currentColor;border-radius:5px;
  background:transparent;color:inherit;font:inherit;line-height:18px;cursor:pointer}
.cb-msg-retry:hover{background:color-mix(in srgb,currentColor 12%,transparent)}
.cb-msg-retry:focus-visible{outline:1px solid var(--cb-accent);outline-offset:2px}
.cb-mempty{padding:10px 8px;border:1px dashed var(--cb-line);border-radius:8px;text-align:center;
  font-size:10.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}

.cb-spark{display:flex;align-items:flex-end;gap:3px;height:46px}
.cb-sparkcol{flex:1;height:100%;display:flex;align-items:flex-end;min-width:2px}
.cb-sparkcol i{display:block;width:100%;border-radius:2px 2px 0 0;background:var(--cb-blue);opacity:.55;transition:height .4s ease}
.cb-sparkcol.is-replace i{background:var(--cb-warn);opacity:.6}
.cb-sparkcol.is-now i{opacity:1;box-shadow:0 0 8px color-mix(in srgb, var(--cb-blue) 55%, transparent)}
.cb-sparkcol.is-now.is-replace i{box-shadow:0 0 8px color-mix(in srgb, var(--cb-warn) 55%, transparent)}

.cb-chips{display:flex;flex-wrap:wrap;gap:6px}
.cb-chip{display:inline-flex;align-items:center;gap:5px;padding:2px 7px;border-radius:5px;border:1px solid var(--cb-track);
  font-size:10px;color:var(--dsw-alias-label-secondary);letter-spacing:.02em;max-width:100%}
.cb-chip b{font-weight:600;color:var(--dsw-alias-label-tertiary);font-size:9px;letter-spacing:.14em;text-transform:uppercase}
.cb-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

.cb-empty-body{font-size:11px;color:var(--dsw-alias-label-secondary);line-height:1.6}

.cb-help p{margin:0;font-size:10px;line-height:1.6;color:var(--dsw-alias-label-tertiary)}

.cb-foldhead{width:100%;margin-bottom:0;padding:0;border:0;background:transparent;font-family:inherit;
  text-align:left;cursor:pointer}
.cb-foldhead:hover{color:var(--dsw-alias-label-secondary)}
.cb-foldhead:focus-visible{outline:1px solid var(--cb-accent);outline-offset:3px;border-radius:4px}
.cb-fold-title{display:inline-flex;align-items:center;gap:5px;min-width:0}
.cb-fold-arrow{display:inline-block;font-size:9px;line-height:1;flex:none}
.cb-foldbody{display:flex;flex-direction:column;gap:10px;margin-top:10px}
.cb-slot-body{gap:0}

.cb-toolbar{display:flex;align-items:center;justify-content:flex-end}
.cb-fold-all{font:inherit;font-size:10px;line-height:16px;padding:1px 9px;border-radius:999px;border:1px solid var(--cb-line);
  background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}
.cb-fold-all:hover{color:var(--dsw-alias-label-primary);border-color:var(--cb-accent)}
.cb-fold-all:focus-visible{outline:1px solid var(--cb-accent);outline-offset:3px}

.cb-trigger{display:inline-flex;align-items:center;gap:6px;font:inherit;font-size:12px;padding:3px 10px;border-radius:999px;
  border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;line-height:20px}
.cb-trigger:hover{border-color:var(--dsw-alias-state-success-primary, #2fbf71);color:var(--dsw-alias-state-success-primary, #2fbf71)}
.cb-trigger svg{width:14px;height:14px}

.cb-ctl-sum{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.cb-ctl-sum .cb-grow{flex:1;min-width:0}
.cb-ctl-btn{display:inline-flex;align-items:center;gap:5px;font:inherit;font-size:10.5px;padding:2px 10px;border-radius:6px;
  border:1px solid var(--cb-line);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;line-height:18px;white-space:nowrap}
.cb-ctl-btn:hover:not(:disabled){border-color:var(--cb-accent);color:var(--dsw-alias-label-primary)}
.cb-ctl-btn:disabled{opacity:.45;cursor:default}
.cb-ctl-btn.is-primary{border-color:var(--cb-accent);color:var(--cb-accent)}
.cb-ctl-btn.is-primary:hover:not(:disabled){background:color-mix(in srgb, var(--cb-accent) 14%, transparent)}
.cb-ctl-body{display:flex;flex-direction:column;gap:11px;margin-top:10px}
.cb-ctl-row{display:flex;flex-direction:column;gap:5px}
.cb-ctl-label{display:flex;align-items:center;justify-content:space-between;gap:8px;
  font-size:9.5px;letter-spacing:.16em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary)}
.cb-ctl-val{font-size:10.5px;color:var(--dsw-alias-label-secondary);letter-spacing:.02em;text-transform:none}
.cb-seg{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}
.cb-segbtn{min-width:0;font:inherit;font-size:10.5px;padding:5px 6px;border:1px solid var(--cb-line);border-radius:6px;
  background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;line-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cb-segbtn:hover{color:var(--dsw-alias-label-primary)}
.cb-segbtn.is-on{background:color-mix(in srgb, var(--cb-accent) 18%, transparent);color:var(--dsw-alias-label-primary);font-weight:600}
.cb-segbtn:disabled{opacity:.5;cursor:default}
.cb-switch{display:inline-flex;align-items:center;gap:7px;font:inherit;font-size:10.5px;padding:0;border:0;background:transparent;
  color:var(--dsw-alias-label-secondary);cursor:pointer}
.cb-switch:disabled{opacity:.5;cursor:default}
.cb-switch i{position:relative;display:inline-block;width:26px;height:14px;border-radius:999px;background:var(--cb-track);
  border:1px solid var(--cb-line);transition:background .18s ease}
.cb-switch i::after{content:"";position:absolute;top:1px;left:1px;width:10px;height:10px;border-radius:50%;
  background:var(--dsw-alias-label-tertiary);transition:transform .18s ease, background .18s ease}
.cb-switch.is-on{color:var(--dsw-alias-label-primary)}
.cb-switch.is-on i{background:color-mix(in srgb, var(--cb-accent) 35%, transparent);border-color:var(--cb-accent)}
.cb-switch.is-on i::after{transform:translateX(12px);background:var(--cb-accent)}
.cb-fields{display:grid;grid-template-columns:1fr 1fr;gap:8px 10px}
.cb-field{display:flex;flex-direction:column;gap:3px;min-width:0}
.cb-field-l{font-size:9.5px;color:var(--dsw-alias-label-tertiary);letter-spacing:.04em}
.cb-input,.cb-select{font:inherit;font-size:11px;width:100%;padding:3px 6px;border-radius:6px;line-height:18px;
  border:1px solid var(--cb-line);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);color-scheme:inherit}
.cb-input:focus,.cb-select:focus{outline:none;border-color:var(--cb-accent)}
.cb-input.is-bad{border-color:var(--dsw-alias-state-error-primary, #e5534b)}
.cb-input:disabled,.cb-select:disabled,.cb-segbtn:disabled,.cb-switch:disabled{cursor:default}
.cb-note{font-size:10px;line-height:1.55;color:var(--dsw-alias-label-tertiary)}
.cb-note.is-err{color:var(--dsw-alias-state-error-primary, #e5534b)}
.cb-note.is-ok{color:var(--cb-accent)}
.cb-ctl-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.cb-ctl-actions .cb-note{flex:1;min-width:0}
.cb-off-banner{border:1px solid var(--cb-warn);border-radius:7px;padding:5px 8px;font-size:10px;line-height:1.5;color:var(--cb-warn)}
.cb-slot-editors{display:flex;flex-direction:column;gap:9px}
.cb-slot-editor{border:1px solid var(--cb-line);border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:7px}
.cb-slot-editor-head{display:flex;align-items:center;gap:6px}
.cb-slot-editor-head .cb-input{flex:1;min-width:0}
.cb-slot-editor .cb-field-l{letter-spacing:.04em}
.cb-slot-editor-row{display:flex;flex-direction:column;gap:4px}
.cb-srcs{display:flex;gap:5px;flex-wrap:wrap}
.cb-src{display:inline-flex;align-items:center;gap:4px;padding:2px 6px;border:1px solid var(--cb-track);border-radius:5px;
  font-size:10px;color:var(--dsw-alias-label-secondary);cursor:pointer}
.cb-src input{margin:0;accent-color:var(--cb-accent)}
.cb-srcnone{font-size:10px;color:var(--dsw-alias-label-tertiary)}
.cb-slot-remove{padding:1px 7px;font-size:9.5px;flex:none}
.cb-slot-add{align-self:flex-start}

@keyframes cbPulse{0%,100%{opacity:1}50%{opacity:.3}}
@media (prefers-reduced-motion: reduce){
  .cb-dot{animation:none}
  .cb-ringbar,.cb-bar i,.cb-sparkcol i{transition:none}
}
`

    /* ------------------------------------------------------------------ *
     * Small presentational pieces
     * ------------------------------------------------------------------ */

    function Glyph(props) {
      const size = props.size || 22
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': true, className: props.className },
        h('path', { d: 'M12 2.4 20.4 7v10L12 21.6 3.6 17V7z', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, opacity: 0.85 }),
        h('path', { d: 'M12 7.3 16.4 9.8v4.4L12 16.7 7.6 14.2V9.8z', fill: props.tone || 'currentColor', opacity: 0.85 })
      )
    }

    function Ring(props) {
      const radius = 36
      const circumference = 2 * Math.PI * radius
      const clamped = Math.max(0, Math.min(1, Number.isFinite(props.percent) ? props.percent : 0))
      return h('svg', { width: 96, height: 96, viewBox: '0 0 96 96', 'aria-hidden': true },
        h('circle', { className: 'cb-ringticks', cx: 48, cy: 48, r: 44, fill: 'none', stroke: 'currentColor', strokeWidth: 1, strokeDasharray: '1 5' }),
        h('circle', { cx: 48, cy: 48, r: radius, fill: 'none', stroke: 'var(--cb-track)', strokeWidth: 5 }),
        h('circle', {
          className: 'cb-ringbar', cx: 48, cy: 48, r: radius, fill: 'none', stroke: 'var(--cb-accent)', strokeWidth: 5,
          strokeLinecap: 'round', strokeDasharray: circumference,
          strokeDashoffset: circumference * (1 - clamped), transform: 'rotate(-90 48 48)',
        })
      )
    }

    function Stat(props) {
      return h('div', { className: 'cb-stat' },
        h('span', { className: 'cb-statv' }, String(props.value)),
        h('span', { className: 'cb-statl' }, props.label)
      )
    }

    function Chip(props) {
      return h('span', { className: 'cb-chip' },
        h('b', null, props.label),
        h('span', null, String(props.value))
      )
    }

    function slotBudgetOf(slot) {
      return slot && slot.rule === 'transcript' ? Number(slot.wholeChars) || 0 : Number(slot.maxChars) || 0
    }

    function fieldsForRule(rule) {
      return rule === 'transcript'
        ? ['wholeChars', 'wholeSnippetChars', 'wholeToolResults']
        : ['maxChars', 'maxEntries', 'snippetChars']
    }

    function configChips(config, tr) {
      if (config === null || typeof config !== 'object') return null
      // Known ids get a plain-language label; an unknown id (a third-party rule or
      // source) is shown as-is rather than as a missing dictionary key.
      const label = (key, fallback) => {
        const value = tr(key)
        return value === key && fallback !== undefined ? String(fallback) : value
      }
      const rule = label('config.rule.' + config.rule, config.rule)
      const sources = Array.isArray(config.sources)
        ? config.sources.map(id => label('config.sources.' + id, id)).join(' + ')
        : ''
      const scope = label('config.scope.' + (config.scope || 'slot'), config.scope || 'slot')
      const budget = Number.isFinite(config.budget) ? config.budget : config.maxChars
      if ((config.scope || 'slot') === 'multi') {
        return h('div', { className: 'cb-chips' }, [
          h(Chip, { key: 'scope', label: tr('config.scope'), value: scope }),
          h(Chip, { key: 'slots', label: tr('config.slots'), value: Array.isArray(config.slots) ? config.slots.length : 0 }),
          h(Chip, { key: 'budget', label: tr('config.budget'), value: budget }),
        ])
      }
      if ((config.scope || 'slot') === 'blank') {
        // A blank rebuild passes nothing from the old conversation: no budget,
        // no part limits — only "what reaches the model".
        return h('div', { className: 'cb-chips' }, [
          h(Chip, { key: 'scope', label: tr('config.scope'), value: scope }),
          h(Chip, { key: 'keep', label: tr('config.keep'), value: tr('config.keep.blank') }),
          h(Chip, { key: 'sources', label: tr('config.sources'), value: tr('config.sources.none') }),
        ])
      }
      const chips = [
        h(Chip, { key: 'scope', label: tr('config.scope'), value: scope }),
        h(Chip, { key: 'rule', label: tr('config.rule'), value: rule }),
        h(Chip, { key: 'sources', label: tr('config.sources'), value: sources }),
        h(Chip, { key: 'budget', label: tr('config.budget'), value: budget }),
      ]
      if ((config.scope || 'slot') === 'whole') {
        chips.push(h(Chip, { key: 'toolResults', label: tr('config.toolResults'), value: config.wholeToolResults }))
      } else if ((config.scope || 'slot') === 'slot') {
        chips.push(h(Chip, { key: 'entries', label: tr('config.entries'), value: config.maxEntries }))
        chips.push(h(Chip, { key: 'snippet', label: tr('config.snippet'), value: config.snippetChars }))
      }
      return h('div', { className: 'cb-chips' }, chips)
    }

    /* ------------------------------------------------------------------ *
     * Switch & settings (talks to the Host control route)
     *
     *   GET  /__context-builder/state            -> { ok, config, raw, rules, limits, writable }
     *   POST /__context-builder/config {patch}   -> { ok, config } | { ok:false, code, message }
     *
     * The route sits behind the page's own signed-in Cookie, so a plain
     * same-origin fetch carries the credential. Every save persists to the
     * profile and restarts the builder; the change applies from the next
     * human message, which the note under the controls says.
     * ------------------------------------------------------------------ */

    const CONTROL_BASE = '/__context-builder'
    const SCOPE_IDS = ['slot', 'multi', 'whole', 'blank']
    const NUMERIC_FIELDS = {
      slot: ['maxChars', 'maxEntries', 'snippetChars'],
      multi: [],
      whole: ['wholeChars', 'wholeSnippetChars', 'wholeToolResults'],
      blank: [],
    }
    const FIELD_LABEL = {
      maxChars: 'config.budget',
      maxEntries: 'config.entries',
      snippetChars: 'config.snippet',
      wholeChars: 'config.budget',
      wholeSnippetChars: 'config.perMessage',
      wholeToolResults: 'config.toolResults',
    }

    async function controlRequest(path, body) {
      if (typeof fetch !== 'function') throw new Error('fetch is not available')
      const init = body === undefined
        ? { method: 'GET', credentials: 'same-origin', headers: { accept: 'application/json' } }
        : {
            method: 'POST', credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(body),
          }
      const res = await fetch(CONTROL_BASE + path, init)
      const text = typeof res.text === 'function' ? await res.text() : ''
      let data = null
      try { data = text ? JSON.parse(text) : null } catch { data = null }
      if (!res.ok) throw new Error((data && (data.message || data.code)) || ('HTTP ' + res.status))
      return data
    }

    function errorText(error) {
      return error && typeof error.message === 'string' ? error.message : String(error)
    }

    /* ------------------------------------------------------------------ *
     * Fold state — every panel can be collapsed.
     *
     * All panels start folded; the reader opens the ones they care about. The
     * choice is remembered per panel in this page's localStorage, and the
     * legacy single-panel choice is carried over. Storage is best-effort: if
     * it is absent or blocked the folds still work, they just start folded.
     * ------------------------------------------------------------------ */

    const FOLD_KEY = 'dsh-context-builder.open-panels'
    const LEGACY_SECTIONS_KEY = 'dsh-context-builder.sections-open'
    const FOLD_IDS = ['controls', 'core', 'slot', 'slots', 'sections', 'history', 'config', 'empty', 'help']

    function readFolds() {
      const folds = {}
      for (const id of FOLD_IDS) folds[id] = false
      try {
        if (typeof localStorage === 'undefined') return folds
        const raw = localStorage.getItem(FOLD_KEY)
        if (raw) {
          const parsed = JSON.parse(raw)
          if (parsed && typeof parsed === 'object') {
            for (const id of FOLD_IDS) folds[id] = parsed[id] === true
          }
          return folds
        }
        // Earlier versions remembered only the "what the model got" list.
        const legacy = localStorage.getItem(LEGACY_SECTIONS_KEY)
        if (legacy !== null) folds.sections = legacy === '1'
      } catch { /* storage blocked or malformed: everything starts folded */ }
      return folds
    }

    function writeFolds(folds) {
      try {
        if (typeof localStorage === 'undefined') return
        localStorage.setItem(FOLD_KEY, JSON.stringify(folds))
      } catch { /* storage blocked: the in-memory toggles still work */ }
    }

    // Fold state is deliberately independent of the projection and controls.
    // A click must not re-render the transcript rows of every other open panel.
    let foldSnapshot = null
    const foldListeners = new Set()

    function getFolds() {
      if (foldSnapshot === null) foldSnapshot = readFolds()
      return foldSnapshot
    }

    function updateFolds(next) {
      foldSnapshot = next
      writeFolds(next)
      for (const listener of [...foldListeners]) listener()
    }

    function subscribeFolds(listener) {
      foldListeners.add(listener)
      return () => { foldListeners.delete(listener) }
    }

    function toggleFold(id) {
      const folds = getFolds()
      updateFolds(Object.assign({}, folds, { [id]: folds[id] !== true }))
    }

    function toggleAll(visibleIds) {
      const folds = getFolds()
      const next = Object.assign({}, folds)
      if (visibleIds.some(id => folds[id] === true)) {
        for (const id of FOLD_IDS) next[id] = false
      } else {
        for (const id of visibleIds) next[id] = true
      }
      updateFolds(next)
    }

    /**
     * Subscribe to one boolean rather than to the whole fold map. React's
     * external-store check then skips every panel whose open state did not
     * change. The fallback also lets the small no-browser test renderer read
     * the current store on its explicit re-render.
     */
    function useFold(id) {
      const read = () => getFolds()[id] === true
      if (typeof React.useSyncExternalStore !== 'function') return read()
      return React.useSyncExternalStore(subscribeFolds, read, read)
    }

    function useAnyFoldOpen(ids) {
      const read = () => {
        const folds = getFolds()
        return ids.some(id => folds[id] === true)
      }
      if (typeof React.useSyncExternalStore !== 'function') return read()
      return React.useSyncExternalStore(subscribeFolds, read, read)
    }

    /** The button that is also a panel's heading row. */
    function foldHead(tr, options) {
      const open = options.open === true
      const summary = options.summary
      return h('button', {
        type: 'button',
        className: 'cb-phead cb-foldhead cb-fold-toggle cb-fold-' + options.id + (options.toggleClass ? ' ' + options.toggleClass : ''),
        'aria-expanded': open ? 'true' : 'false',
        'aria-controls': 'cb-fold-body-' + options.id,
        title: tr(open ? 'fold.collapse' : 'fold.expand'),
        onClick: options.onToggle,
      },
        h('span', { className: 'cb-fold-title' },
          h('span', { className: 'cb-fold-arrow', 'aria-hidden': 'true' }, open ? '▾' : '▸'),
          options.title
        ),
        summary === undefined || summary === null
          ? null
          : (typeof summary === 'string' || typeof summary === 'number'
              ? h('span', { className: 'cb-dim' }, String(summary))
              : summary)
      )
    }

    /**
     * A folded-by-default panel. Each instance owns only its subscription;
     * the content is supplied ready-made by Panel, so toggling this panel
     * never has to ask Panel to rebuild the rest of the dashboard.
     */
    function FoldSection(props) {
      const id = props.id
      const open = useFold(id)
      return h('section', { className: 'cb-panel' + (props.className ? ' ' + props.className : '') },
        foldHead(props.tr, Object.assign({}, props, { open, onToggle: () => toggleFold(id) })),
        open ? h('div', {
          className: 'cb-foldbody' + (props.bodyClass ? ' ' + props.bodyClass : ''),
          id: 'cb-fold-body-' + id,
        }, ...props.content) : null
      )
    }

    /** The only part interested in whether *any* visible panel is open. */
    function FoldToolbar(props) {
      const tr = props.tr
      const anyOpen = useAnyFoldOpen(props.ids)
      return h('div', { className: 'cb-toolbar' },
        h('button', {
          type: 'button', className: 'cb-fold-all',
          'aria-expanded': anyOpen ? 'true' : 'false',
          onClick: () => toggleAll(props.ids),
        }, (anyOpen ? '▴ ' : '▾ ') + tr(anyOpen ? 'fold.collapseAll' : 'fold.expandAll'))
      )
    }

    /** A folded-by-default panel: heading row always visible, body only when open. */
    function foldSection(tr, options, ...body) {
      return h(FoldSection, Object.assign({ tr, content: body }, options))
    }

    // An opened snapshot can contain dozens of parts. Put the first screenful
    // in the DOM immediately, then add the rest in small animation-frame
    // slices. This keeps the click responsive without hiding any excerpt.
    const SECTION_BATCH = 12

    function SectionList(props) {
      const sections = props.sections
      const count = sections.length
      const [limit, setLimit] = React.useState(SECTION_BATCH)
      const useEffect = typeof React.useEffect === 'function' ? React.useEffect : () => {}
      useEffect(() => {
        if (limit >= count) return undefined
        if (typeof requestAnimationFrame !== 'function' && typeof setTimeout !== 'function') return undefined
        let cancelled = false
        const advance = () => {
          if (!cancelled) setLimit(current => Math.min(count, current + SECTION_BATCH))
        }
        const byFrame = typeof requestAnimationFrame === 'function'
        const handle = byFrame ? requestAnimationFrame(advance) : setTimeout(advance, 0)
        return () => {
          cancelled = true
          if (byFrame) {
            if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(handle)
          } else if (typeof clearTimeout === 'function') clearTimeout(handle)
        }
      }, [limit, count])

      return h('div', { className: 'cb-secs', 'aria-busy': limit < count ? 'true' : undefined },
        sections.slice(0, Math.min(limit, count)).map((section, index) => h('div', {
          className: 'cb-sec', key: index,
          style: { '--cb-w': Math.max(4, Math.round(100 * (section.chars || 0) / props.maxChars)) + '%' },
        },
          h('span', { className: 'cb-sec-name', title: section.name }, section.name),
          h('span', { className: 'cb-sec-chars' }, String(section.chars)),
          h('span', { className: 'cb-sec-text', title: section.text }, String(section.text || '').replace(/\s+/g, ' '))
        ))
      )
    }

    /* ------------------------------------------------------------------ *
     * The whole-rebuild message list
     *
     * A message row is no longer a generic excerpt: it is a typed card with
     * its own colour and glyph, grouped by the DSH turn it belongs to. The
     * first screenful renders immediately; later cards arrive on animation
     * frames, exactly like the generic excerpt list above.
     * ------------------------------------------------------------------ */

    // One distinct accent per model-visible message type. The fallback hue is
    // used for a custom kind registered by another plugin.
    const MESSAGE_TYPE_META = {
      incoming: { glyph: '↳', color: '#ff7c88' },
      user: { glyph: 'U', color: '#6fb3ff' },
      assistant: { glyph: 'A', color: '#42d7a0' },
      tool: { glyph: 'T', color: '#f6b94a' },
      note: { glyph: 'N', color: '#38cfe6' },
      system: { glyph: 'S', color: '#b69cff' },
      developer: { glyph: 'D', color: '#ff8ac5' },
      builder: { glyph: 'B', color: '#a9b4c4' },
    }
    const MESSAGE_TYPE_FALLBACK = { glyph: '•', color: '#a9b4c4' }
    const MESSAGE_TYPE_ORDER = ['incoming', 'user', 'assistant', 'tool', 'note', 'system', 'developer', 'builder']
    const MESSAGE_STATUS_ORDER = ['kept', 'rewritten', 'omitted', 'fixed', 'live', 'incoming']

    function messageTypeMeta(type) {
      return Object.prototype.hasOwnProperty.call(MESSAGE_TYPE_META, type) ? MESSAGE_TYPE_META[type] : MESSAGE_TYPE_FALLBACK
    }

    /**
     * Give every row a positive turn number. New records carry `turn` from the
     * host; older check records did not. For those, start one group at the
     * first human/incoming message and open a new group at every later one.
     */
    function assignMessageTurns(rows) {
      const hasExplicit = rows.some(row => row.turn !== null)
      let current = 1
      let humanSeen = false
      return rows.map((row) => {
        let turn = row.turn
        if (turn === null) {
          if (!hasExplicit) {
            const boundary = row.type === 'user' || row.type === 'incoming'
            if (boundary) {
              if (humanSeen) current += 1
              else humanSeen = true
            }
          }
          turn = current
        } else {
          current = turn
        }
        return Object.assign({}, row, { turn })
      })
    }

    /** Normalize the raw telemetry rows into the model a message card needs. */
    function buildWholeMessageRows(rawMessages, tr) {
      const rows = []
      const list = Array.isArray(rawMessages) ? rawMessages : []
      const lookup = (key) => {
        const value = tr(key)
        return value === key ? null : value
      }
      for (let index = 0; index < list.length; index++) {
        const item = list[index]
        if (item === null || typeof item !== 'object') continue
        const type = typeof item.kind === 'string' && item.kind.length > 0
          ? item.kind
          : (typeof item.role === 'string' && item.role.length > 0 ? item.role : 'user')
        let role = lookup('whole.role.' + type)
        if (role === null && typeof item.role === 'string' && item.role.length > 0) role = lookup('whole.role.' + item.role)
        if (role === null) role = type
        const rawStatus = typeof item.status === 'string' ? item.status : ''
        const status = rawStatus.length > 0 ? (lookup('whole.status.' + rawStatus) ?? rawStatus) : ''
        const preview = typeof item.preview === 'string' ? item.preview : ''
        const meta = messageTypeMeta(type)
        const chars = Number.isSafeInteger(item.chars) && item.chars >= 0 ? item.chars : preview.length
        rows.push({
          key: String(index),
          seq: Number.isSafeInteger(item.seq) ? item.seq : null,
          role,
          status,
          statusId: rawStatus,
          type,
          glyph: meta.glyph,
          color: meta.color,
          chars,
          preview,
          text: preview.length > 0 ? preview + (chars > preview.length ? '…' : '') : tr('whole.message.noText'),
          turn: Number.isSafeInteger(item.turn) && item.turn > 0 ? item.turn : null,
        })
      }
      return assignMessageTurns(rows)
    }

    /* ------------------------------------------------------------------ *
     * Content-aware rendering for a message card body
     *
     * The host only stores a bounded preview, so rendering must stay useful
     * even when Markdown, a code fence or a JSON value is cut in the middle.
     * Everything becomes React text elements (never innerHTML), and only
     * http(s) URLs become links.
     * ------------------------------------------------------------------ */

    const MESSAGE_INLINE_RULES = [
      { type: 'code', pattern: /`([^`\n]+)`/g },
      { type: 'strong', pattern: /\*\*([\s\S]+?)\*\*/g },
      { type: 'strong', pattern: /__([\s\S]+?)__/g },
      { type: 'strike', pattern: /~~([\s\S]+?)~~/g },
      { type: 'em', pattern: /(?<!\*)\*(?!\*)([^*\n]+?)\*(?!\*)/g },
      { type: 'link', pattern: /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g },
      { type: 'url', pattern: /https?:\/\/[^\s<>()]+/g },
      { type: 'tag', pattern: /<\/?[A-Za-z][^>\n]{0,120}>/g },
    ]
    const MESSAGE_HEADING_RULE = /^\s{0,3}(#{1,6})\s+(.*)$/
    const MESSAGE_FENCE_RULE = /^\s*(`{3,}|~{3,})\s*([^`]*)$/
    const MESSAGE_LIST_RULE = /^\s*([-*+]|\d+[.)])\s+(.*)$/
    const MESSAGE_QUOTE_RULE = /^\s*>\s?/
    const MESSAGE_HR_RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/

    function renderMessageInline(text, keyPrefix, depth) {
      if (typeof text !== 'string' || text.length === 0) return []
      if (depth > 6) return [text]
      const out = []
      let index = 0
      let token = 0
      while (index < text.length) {
        let best = null
        for (const rule of MESSAGE_INLINE_RULES) {
          rule.pattern.lastIndex = index
          const match = rule.pattern.exec(text)
          if (match !== null && (best === null || match.index < best.match.index)) best = { rule, match }
        }
        if (best === null) {
          out.push(text.slice(index))
          break
        }
        const rule = best.rule
        const match = best.match
        if (match.index > index) out.push(text.slice(index, match.index))
        const key = keyPrefix + '-' + token
        token += 1
        if (rule.type === 'code') {
          out.push(h('code', { key, className: 'cb-md-inline-code' }, match[1]))
        } else if (rule.type === 'tag') {
          out.push(h('code', { key, className: 'cb-md-tag' }, match[0]))
        } else if (rule.type === 'url') {
          let url = match[0]
          const suffixMatch = /[.,;:!?]+$/.exec(url)
          const suffix = suffixMatch === null ? '' : suffixMatch[0]
          if (suffix.length > 0) url = url.slice(0, -suffix.length)
          out.push(h('a', {
            key, className: 'cb-md-link', href: url, target: '_blank', rel: 'noreferrer noopener',
          }, url))
          if (suffix.length > 0) out.push(suffix)
        } else if (rule.type === 'link') {
          out.push(h('a', {
            key, className: 'cb-md-link', href: match[2], target: '_blank', rel: 'noreferrer noopener',
          }, renderMessageInline(match[1], key + '-l', depth + 1)))
        } else if (rule.type === 'strong') {
          out.push(h('strong', { key }, renderMessageInline(match[1], key + '-s', depth + 1)))
        } else if (rule.type === 'em') {
          out.push(h('em', { key }, renderMessageInline(match[1], key + '-e', depth + 1)))
        } else if (rule.type === 'strike') {
          out.push(h('del', { key }, renderMessageInline(match[1], key + '-d', depth + 1)))
        }
        index = match.index + match[0].length
      }
      return out
    }

    function highlightJsonText(text, keyPrefix) {
      const pattern = /("(?:\\.|[^"\\])*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g
      const out = []
      let last = 0
      let token = 0
      let match
      while ((match = pattern.exec(text)) !== null) {
        if (match.index > last) out.push(text.slice(last, match.index))
        let className = 'cb-md-token cb-json-number'
        if (match[1] !== undefined) {
          className = match[2] !== undefined ? 'cb-md-token cb-json-key' : 'cb-md-token cb-json-string'
        } else if (/^(?:true|false|null)$/.test(match[0])) {
          className = 'cb-md-token cb-json-literal'
        }
        out.push(h('span', { key: keyPrefix + '-' + token, className }, match[0]))
        token += 1
        last = pattern.lastIndex
      }
      if (last < text.length) out.push(text.slice(last))
      return out
    }

    function looksLikeJsonPreview(text) {
      const value = String(text).trim()
      if (value.length === 0) return false
      if (value[0] === '{') return /^\{\s*(?:"|\})/.test(value)
      if (value[0] === '[') return /^\[\s*(?:\{|\[|"|-?\d|true\b|false\b|null\b|\])/.test(value)
      return false
    }

    function renderMessageCode(text, lang, keyPrefix) {
      return h('pre', {
        key: keyPrefix, className: 'cb-md-code', ...(lang.length > 0 ? { 'data-lang': lang } : {}),
      }, h('code', null, lang === 'json' ? highlightJsonText(text, keyPrefix + '-j') : text))
    }

    function renderMessageJson(text, keyPrefix) {
      let source = text.trim()
      let suffix = ''
      if (source.endsWith('…')) {
        source = source.slice(0, -1)
        suffix = '…'
      }
      try {
        const value = JSON.parse(source)
        if (value !== null && typeof value === 'object') {
          const pretty = JSON.stringify(value, null, 2)
          return renderMessageCode(suffix.length > 0 ? pretty + '\n' + suffix : pretty, 'json', keyPrefix)
        }
      } catch { /* a truncated or non-JSON preview stays as source text */ }
      return renderMessageCode(text, 'json', keyPrefix)
    }

    function renderMessageMarkdown(text, keyPrefix, depth = 0) {
      const lines = String(text).replace(/\r\n?/g, '\n').split('\n')
      const out = []
      let index = 0
      let token = 0
      const nextKey = kind => keyPrefix + '-' + kind + '-' + (token++)
      const startsBlock = line => MESSAGE_FENCE_RULE.test(line) || MESSAGE_HEADING_RULE.test(line)
        || MESSAGE_HR_RULE.test(line) || MESSAGE_QUOTE_RULE.test(line) || MESSAGE_LIST_RULE.test(line)
      while (index < lines.length) {
        const line = lines[index]
        if (line.trim() === '') {
          index += 1
          continue
        }
        const fence = MESSAGE_FENCE_RULE.exec(line)
        if (fence !== null) {
          const marker = fence[1]
          const info = fence[2].trim()
          const lang = (info.length > 0 ? info.split(/\s+/)[0] : '').toLowerCase()
          const closePattern = new RegExp('^\\s*' + (marker[0] === '`' ? '`' : '~') + '{' + marker.length + ',}\\s*$')
          const code = []
          index += 1
          while (index < lines.length && !closePattern.test(lines[index])) {
            code.push(lines[index])
            index += 1
          }
          if (index < lines.length) index += 1
          out.push(renderMessageCode(code.join('\n'), lang, nextKey('code')))
          continue
        }
        const heading = MESSAGE_HEADING_RULE.exec(line)
        if (heading !== null) {
          out.push(h('div', {
            key: nextKey('h'), className: 'cb-md-h cb-md-h' + heading[1].length,
          }, renderMessageInline(heading[2], nextKey('hi'), depth + 1)))
          index += 1
          continue
        }
        if (MESSAGE_HR_RULE.test(line)) {
          out.push(h('hr', { key: nextKey('hr'), className: 'cb-md-hr' }))
          index += 1
          continue
        }
        if (MESSAGE_QUOTE_RULE.test(line)) {
          const quoted = []
          while (index < lines.length && MESSAGE_QUOTE_RULE.test(lines[index])) {
            quoted.push(lines[index].replace(MESSAGE_QUOTE_RULE, ''))
            index += 1
          }
          const inner = depth < 4
            ? renderMessageMarkdown(quoted.join('\n'), nextKey('bq'), depth + 1)
            : renderMessageInline(quoted.join('\n'), nextKey('bqi'), depth + 1)
          out.push(h('blockquote', { key: nextKey('quote'), className: 'cb-md-quote' }, inner))
          continue
        }
        const listStart = MESSAGE_LIST_RULE.exec(line)
        if (listStart !== null) {
          const ordered = /^\d/.test(listStart[1])
          const items = []
          while (index < lines.length) {
            const item = MESSAGE_LIST_RULE.exec(lines[index])
            if (item === null) break
            let contentText = item[2]
            index += 1
            while (index < lines.length && lines[index].trim() !== ''
              && !MESSAGE_LIST_RULE.test(lines[index]) && !startsBlock(lines[index])) {
              contentText += '\n' + lines[index].trim()
              index += 1
            }
            items.push(h('li', { key: nextKey('li') }, renderMessageInline(contentText, nextKey('lii'), depth + 1)))
          }
          out.push(h(ordered ? 'ol' : 'ul', { key: nextKey('list'), className: 'cb-md-list' }, items))
          continue
        }
        const paragraph = [line]
        index += 1
        while (index < lines.length && lines[index].trim() !== '' && !startsBlock(lines[index])) {
          paragraph.push(lines[index])
          index += 1
        }
        out.push(h('p', { key: nextKey('p'), className: 'cb-md-p' },
          renderMessageInline(paragraph.join('\n'), nextKey('pi'), depth + 1)))
      }
      return out
    }

    function renderMessageText(text, keyPrefix) {
      if (typeof text !== 'string' || text.length === 0) return null
      if (looksLikeJsonPreview(text)) return renderMessageJson(text, keyPrefix + '-json')
      const blocks = renderMessageMarkdown(text, keyPrefix + '-md')
      return blocks.length > 0 ? blocks : text
    }

    function renderMessageContent(row, keyPrefix, fullText) {
      if (typeof fullText === 'string') {
        const loaded = renderMessageText(fullText, keyPrefix + '-full')
        return loaded === null ? row.text : loaded
      }
      if (!row.preview) return row.text
      const preview = renderMessageText(row.text, keyPrefix)
      return preview === null ? row.text : preview
    }

    function WholeMessageCard(props) {
      const row = props.row
      const statusClass = row.statusId.length > 0 ? ' is-' + row.statusId.replace(/[^a-z0-9_-]/gi, '') : ''
      const canExpand = row.seq !== null && row.preview.length > 0 && row.chars > row.preview.length
      const expanded = canExpand && props.expanded === true
      const detail = expanded ? props.detail : null
      const loadedText = detail !== null && detail !== undefined && detail.phase === 'ready' ? detail.text : undefined
      const loading = expanded && detail !== null && detail !== undefined && detail.phase === 'loading'
      const failed = expanded && detail !== null && detail !== undefined && detail.phase === 'error'
      const buttonLabel = expanded
        ? (loading ? props.tr('whole.messages.full.loading') : props.tr('whole.messages.full.collapse'))
        : props.tr('whole.messages.full.expand', { n: row.chars })
      return h('article', {
        className: 'cb-msg',
        'data-kind': row.type,
        'data-status': row.statusId,
        style: { '--cb-type': row.color },
      },
        h('span', { className: 'cb-msg-avatar', 'aria-hidden': 'true' }, row.glyph),
        h('div', { className: 'cb-msg-head' },
          h('span', { className: 'cb-msg-role' }, row.role),
          row.status.length > 0 ? h('span', { className: 'cb-msg-sep', 'aria-hidden': 'true' }, '·') : null,
          row.status.length > 0 ? h('span', { className: 'cb-msg-status' + statusClass }, row.status) : null,
          h('span', { className: 'cb-msg-meta' },
            row.seq !== null ? h('span', { className: 'cb-msg-seq' }, '#' + row.seq) : null,
            h('span', { className: 'cb-msg-chars' }, props.tr('whole.messages.chars', { n: row.chars }))
          )
        ),
        h('div', { className: 'cb-msg-text' }, renderMessageContent(row, 'msg-' + row.key, loadedText)),
        loading ? h('div', { className: 'cb-msg-fullstate', key: 'loading' }, props.tr('whole.messages.full.loading')) : null,
        failed ? h('div', { className: 'cb-msg-fullstate is-error', key: 'error' },
          props.tr('whole.messages.full.error') + (detail.error ? '：' + detail.error : ' '),
          h('button', {
            type: 'button', className: 'cb-msg-retry',
            onClick: () => props.onRetryFull(row),
          }, props.tr('whole.messages.full.retry'))
        ) : null,
        canExpand ? h('div', { className: 'cb-msg-foot', key: 'foot' },
          h('button', {
            type: 'button', className: 'cb-msg-fullbtn',
            'aria-expanded': expanded ? 'true' : 'false',
            disabled: loading,
            onClick: () => props.onToggleFull(row),
          }, buttonLabel)
        ) : null
      )
    }

    /**
     * "User" is the whole user side of the conversation, so its filter also
     * finds the newest prompt (kind "incoming"). The dedicated incoming chip
     * stays available as the narrower shortcut.
     */
    function messageMatchesKind(row, kind) {
      if (kind === 'all') return true
      if (kind === 'user') return row.type === 'user' || row.type === 'incoming'
      return row.type === kind
    }

    function WholeMessageList(props) {
      const tr = props.tr
      const rows = buildWholeMessageRows(props.messages, tr)
      const [kindFilter, setKindFilter] = React.useState('all')
      const [statusFilter, setStatusFilter] = React.useState('all')
      // undefined = follow the newest visible turn; null = user collapsed all;
      // a number = the one turn the user explicitly has open.
      const [openTurn, setOpenTurn] = React.useState(undefined)
      const [limit, setLimit] = React.useState(SECTION_BATCH)
      const [expandedMessages, setExpandedMessages] = React.useState({})
      const [fullMessages, setFullMessages] = React.useState({})
      const useEffect = typeof React.useEffect === 'function' ? React.useEffect : () => {}

      const typeSeen = []
      const typeInfo = {}
      const statusSeen = []
      const statusLabels = {}
      for (const row of rows) {
        if (typeInfo[row.type] === undefined) {
          typeInfo[row.type] = { label: row.role, color: row.color }
          typeSeen.push(row.type)
        }
        if (statusLabels[row.statusId] === undefined) {
          statusLabels[row.statusId] = row.status.length > 0 ? row.status : '—'
          statusSeen.push(row.statusId)
        }
      }
      const typeIds = MESSAGE_TYPE_ORDER.filter(id => typeSeen.includes(id))
        .concat(typeSeen.filter(id => !MESSAGE_TYPE_ORDER.includes(id)))
      const statusIds = MESSAGE_STATUS_ORDER.filter(id => statusSeen.includes(id))
        .concat(statusSeen.filter(id => !MESSAGE_STATUS_ORDER.includes(id)))

      const countInto = (list, pick) => {
        const counts = {}
        for (const row of list) counts[pick(row)] = (counts[pick(row)] || 0) + 1
        return counts
      }
      // Counts beside one filter respect the other filter, so a chip never
      // promises rows that the current combination would hide.
      const statusBase = statusFilter === 'all' ? rows : rows.filter(row => row.statusId === statusFilter)
      const kindBase = rows.filter(row => messageMatchesKind(row, kindFilter))
      const kindCounts = countInto(statusBase, row => row.type)
      const statusCounts = countInto(kindBase, row => row.statusId)
      const filtered = rows.filter(row => messageMatchesKind(row, kindFilter)
        && (statusFilter === 'all' || row.statusId === statusFilter))
      const kindLabel = type => type === 'user' ? tr('whole.messages.filter.user') : typeInfo[type].label
      const kindChipCount = type => type === 'user'
        ? (kindCounts.user || 0) + (kindCounts.incoming || 0)
        : (kindCounts[type] || 0)

      const groups = []
      const groupAt = new Map()
      for (const row of filtered) {
        let group = groupAt.get(row.turn)
        if (group === undefined) {
          group = { turn: row.turn, rows: [] }
          groupAt.set(row.turn, group)
          groups.push(group)
        }
        group.rows.push(row)
      }
      const latestTurn = groups.length > 0 ? groups[groups.length - 1].turn : null
      const chosenOpenTurn = typeof openTurn === 'number' && groups.some(group => group.turn === openTurn)
        ? openTurn
        : null
      const activeTurn = openTurn === null ? null : (chosenOpenTurn !== null ? chosenOpenTurn : latestTurn)
      const openGroup = activeTurn === null ? null : groups.find(group => group.turn === activeTurn) || null
      const openCount = openGroup === null ? 0 : openGroup.rows.length

      useEffect(() => {
        if (limit >= openCount) return undefined
        if (typeof requestAnimationFrame !== 'function' && typeof setTimeout !== 'function') return undefined
        let cancelled = false
        const advance = () => {
          if (!cancelled) setLimit(current => Math.min(openCount, current + SECTION_BATCH))
        }
        const byFrame = typeof requestAnimationFrame === 'function'
        const handle = byFrame ? requestAnimationFrame(advance) : setTimeout(advance, 0)
        return () => {
          cancelled = true
          if (byFrame) {
            if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(handle)
          } else if (typeof clearTimeout === 'function') clearTimeout(handle)
        }
      }, [limit, openCount])

      const resetPaging = () => setLimit(SECTION_BATCH)
      const pickKind = (id) => {
        setKindFilter(kindFilter === id ? 'all' : id)
        resetPaging()
      }
      const pickStatus = (id) => {
        setStatusFilter(statusFilter === id ? 'all' : id)
        resetPaging()
      }
      const clearFilters = () => {
        setKindFilter('all')
        setStatusFilter('all')
        resetPaging()
      }
      const toggleGroup = (turn) => {
        setOpenTurn(activeTurn === turn ? null : turn)
        resetPaging()
      }
      const loadFullMessage = (row) => {
        if (row.seq === null) return
        setFullMessages(previous => Object.assign({}, previous, { [row.key]: { phase: 'loading' } }))
        const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
        const requestPath = '/message?sessionId=' + encodeURIComponent(sessionId)
          + '&seq=' + encodeURIComponent(String(row.seq))
        controlRequest(requestPath).then((result) => {
          if (result === null || result === undefined || result.ok !== true || typeof result.text !== 'string') {
            throw new Error('bad full-message response')
          }
          setFullMessages(previous => Object.assign({}, previous, {
            [row.key]: { phase: 'ready', text: result.text },
          }))
        }, (error) => {
          setFullMessages(previous => Object.assign({}, previous, {
            [row.key]: { phase: 'error', error: errorText(error) },
          }))
        })
      }
      const toggleFullMessage = (row) => {
        if (expandedMessages[row.key] === true) {
          setExpandedMessages(previous => Object.assign({}, previous, { [row.key]: false }))
          return
        }
        setExpandedMessages(previous => Object.assign({}, previous, { [row.key]: true }))
        const detail = fullMessages[row.key]
        if (detail === undefined || detail.phase === 'error') loadFullMessage(row)
      }
      const retryFullMessage = (row) => loadFullMessage(row)

      const kindChips = [
        h('button', {
          type: 'button', key: 'kind:all',
          'data-filter': 'kind', 'data-value': 'all',
          className: 'cb-mfilter' + (kindFilter === 'all' ? ' is-on' : ''),
          'aria-pressed': kindFilter === 'all' ? 'true' : 'false',
          title: tr('whole.messages.filter.type') + ' · ' + tr('whole.messages.filter.all'),
          'aria-label': tr('whole.messages.filter.type') + ' · ' + tr('whole.messages.filter.all') + ' ' + statusBase.length,
          onClick: () => pickKind('all'),
        }, tr('whole.messages.filter.all'), h('span', { className: 'cb-mfilter-n' }, String(statusBase.length))),
      ]
      for (const type of typeIds) {
        const info = typeInfo[type]
        const label = kindLabel(type)
        const count = kindChipCount(type)
        kindChips.push(h('button', {
          type: 'button', key: 'kind:' + type,
          'data-filter': 'kind', 'data-value': type,
          className: 'cb-mfilter' + (kindFilter === type ? ' is-on' : ''),
          'aria-pressed': kindFilter === type ? 'true' : 'false',
          title: tr('whole.messages.filter.type') + ' · ' + label,
          'aria-label': tr('whole.messages.filter.type') + ' · ' + label + ' ' + count,
          style: { '--cb-type': info.color },
          onClick: () => pickKind(type),
        },
          h('i', { className: 'cb-mfilter-dot', 'aria-hidden': 'true' }),
          label,
          h('span', { className: 'cb-mfilter-n' }, String(count))
        ))
      }

      const statusChips = [
        h('button', {
          type: 'button', key: 'status:all',
          'data-filter': 'status', 'data-value': 'all',
          className: 'cb-mfilter' + (statusFilter === 'all' ? ' is-on' : ''),
          'aria-pressed': statusFilter === 'all' ? 'true' : 'false',
          title: tr('whole.messages.filter.status') + ' · ' + tr('whole.messages.filter.all'),
          'aria-label': tr('whole.messages.filter.status') + ' · ' + tr('whole.messages.filter.all') + ' ' + kindBase.length,
          onClick: () => pickStatus('all'),
        }, tr('whole.messages.filter.all'), h('span', { className: 'cb-mfilter-n' }, String(kindBase.length))),
      ]
      for (const status of statusIds) {
        const count = statusCounts[status] || 0
        statusChips.push(h('button', {
          type: 'button', key: 'status:' + status,
          'data-filter': 'status', 'data-value': status,
          className: 'cb-mfilter' + (statusFilter === status ? ' is-on' : ''),
          'aria-pressed': statusFilter === status ? 'true' : 'false',
          title: tr('whole.messages.filter.status') + ' · ' + statusLabels[status],
          'aria-label': tr('whole.messages.filter.status') + ' · ' + statusLabels[status] + ' ' + count,
          onClick: () => pickStatus(status),
        }, statusLabels[status], h('span', { className: 'cb-mfilter-n' }, String(count))))
      }

      const filters = h('div', {
        key: 'filters', className: 'cb-mfilters', role: 'group', 'aria-label': tr('whole.messages.filter'),
      },
        h('div', { className: 'cb-mfrow' },
          h('span', { className: 'cb-mflabel' }, tr('whole.messages.filter.type')),
          h('div', { className: 'cb-mfchips', role: 'group', 'aria-label': tr('whole.messages.filter.type') }, kindChips)
        ),
        h('div', { className: 'cb-mfrow' },
          h('span', { className: 'cb-mflabel' }, tr('whole.messages.filter.status')),
          h('div', { className: 'cb-mfchips', role: 'group', 'aria-label': tr('whole.messages.filter.status') }, statusChips)
        ),
        h('div', { className: 'cb-mfsum' },
          h('span', { className: 'cb-mfcount', title: tr('whole.messages.filter.countHint') },
            tr('whole.messages.filter.count', { shown: filtered.length, total: rows.length })),
          (kindFilter !== 'all' || statusFilter !== 'all')
            ? h('button', { type: 'button', className: 'cb-mclear', onClick: clearFilters }, tr('whole.messages.filter.clear'))
            : null
        )
      )

      const visible = openGroup === null ? [] : openGroup.rows.slice(0, Math.min(limit, openGroup.rows.length))

      const groupNodes = []
      for (const group of groups) {
        const turnKey = String(group.turn)
        const open = activeTurn !== null && group.turn === activeTurn
        const groupVisible = open ? visible : []
        const title = group.turn === null ? tr('whole.messages.turn.other') : tr('whole.messages.turn', { n: group.turn })
        const bodyId = 'cb-msg-' + (props.idPrefix || 'whole') + '-turn-' + turnKey
        groupNodes.push(h('section', {
          className: 'cb-mgroup' + (open ? ' is-open' : ''),
          key: 'turn:' + turnKey, 'data-turn': group.turn,
        },
          h('button', {
            type: 'button', className: 'cb-mgroup-head',
            'aria-expanded': open ? 'true' : 'false', 'aria-controls': bodyId,
            title: tr(open ? 'whole.messages.collapse' : 'whole.messages.expand'),
            onClick: () => toggleGroup(group.turn),
          },
            h('span', { className: 'cb-mgroup-arrow', 'aria-hidden': 'true' }, open ? '▾' : '▸'),
            h('span', { className: 'cb-mgroup-title' }, title),
            h('span', { className: 'cb-mgroup-line', 'aria-hidden': 'true' }),
            h('span', { className: 'cb-mgroup-count' }, tr('whole.messages.count', { n: group.rows.length }))
          ),
          open
            ? h('div', { className: 'cb-mgroup-body', id: bodyId },
                groupVisible.map(row => h(WholeMessageCard, {
                  key: row.key,
                  row,
                  tr,
                  expanded: expandedMessages[row.key] === true,
                  detail: fullMessages[row.key],
                  onToggleFull: toggleFullMessage,
                  onRetryFull: retryFullMessage,
                })))
            : null
        ))
      }

      const children = [filters]
      if (filtered.length === 0) {
        children.push(h('div', { key: 'empty', className: 'cb-mempty' }, tr('whole.messages.filter.empty')))
      } else {
        children.push(h('div', { key: 'groups', className: 'cb-mgroups' }, groupNodes))
      }
      return h('div', {
        className: 'cb-messages',
        'aria-busy': visible.length < openCount ? 'true' : undefined,
      }, children)
    }

    /** One active lane in the multi-slot telemetry panel. */
    function SlotCard(props) {
      const tr = props.tr
      const slot = props.slot
      const title = (slot && slot.slotTitle) || props.title
      const header = h('div', { className: 'cb-slotcardhead' },
        h('span', { className: 'cb-slotcardtitle' }, title),
        h('span', { className: 'cb-slotcardid' }, props.id)
      )
      if (slot === null) {
        return h('div', { className: 'cb-slotcard' },
          header,
          h('div', { className: 'cb-slotcardwait' }, tr('slots.waiting'))
        )
      }
      const replaced = slot.mode === 'replace'
      const sections = Array.isArray(slot.sections) ? slot.sections : []
      const maxSectionChars = sections.reduce((max, section) => Math.max(max, section.chars || 0), 1)
      const max = Number.isFinite(props.budget) ? props.budget : slotBudgetOf(props.definition)
      const percent = max > 0 ? Math.max(0, Math.min(1, Number(slot.chars) / max)) : 0
      return h('div', { className: 'cb-slotcard' },
        header,
        h('div', { className: 'cb-digest' }, h('b', null, tr('slot.digest')), slot.digest || '—'),
        h('div', { className: 'cb-slotrow' },
          h('span', { className: 'cb-mode' + (replaced ? ' is-replace' : '') }, tr(replaced ? 'slot.mode.replace' : 'slot.mode.append')),
          h('span', { className: 'cb-chars' }, tr('slot.chars', { used: slot.chars, max })),
          h('span', { className: 'cb-from' }, replaced && slot.replacedSeq !== null && slot.replacedSeq !== undefined
            ? tr('slot.from', { seq: slot.replacedSeq })
            : tr('slot.first'))
        ),
        h('div', { className: 'cb-bar' }, h('i', { style: { width: Math.round(percent * 100) + '%' } })),
        h('div', { className: 'cb-slotcardsecs' },
          h(SectionList, { key: slot.seq, sections, maxChars: maxSectionChars }),
          h('div', { className: 'cb-hint' }, tr('sections.hint'))
        )
      )
    }

    /**
     * Editor cards for the lanes of `scope: "multi"`. Pure rendering: every
     * change is committed by an action owned by Panel, which persists the
     * complete normalized slot list through the control route.
     */
    function renderSlotEditors({ tr, data, config, edits, actions, disabled }) {
      const slots = Array.isArray(config.slots) ? config.slots : []
      const rules = Array.isArray(data.rules) ? data.rules.filter(id => id !== 'blank') : []
      const sources = Array.isArray(data.sources) ? data.sources : []
      const limits = data.limits || {}
      const titleMax = data.slotLimit && Number.isFinite(data.slotLimit.titleMax) ? data.slotLimit.titleMax : 80
      const slotLimit = data.slotLimit && Number.isFinite(data.slotLimit.max) ? data.slotLimit.max : 8
      const labelOf = (kind, id) => {
        const key = kind + '.' + id
        const value = tr(key)
        return value === key ? id : value
      }
      const hasEdit = key => Object.prototype.hasOwnProperty.call(edits, key)

      const editors = slots.map((slot) => {
        const prefix = 'slot.' + slot.id + '.'
        const titleKey = prefix + 'title'
        const title = hasEdit(titleKey) ? edits[titleKey] : String(slot.title ?? '')
        const selectedRule = rules.includes(slot.rule) ? rules : [...rules, slot.rule]
        const chosenSources = Array.isArray(slot.sources) ? slot.sources : []
        const fields = fieldsForRule(slot.rule)

        return h('div', { className: 'cb-slot-editor', key: slot.id },
          h('div', { className: 'cb-slot-editor-head' },
            h('input', {
              className: 'cb-input', type: 'text', value: title, maxLength: titleMax, disabled,
              'aria-label': tr('control.slot.title'), placeholder: tr('control.slot.title'),
              onChange: (event) => { const next = event && event.target ? event.target.value : event; actions.edit(titleKey, next) },
              onBlur: () => actions.commitSlotTitle(slot.id),
              onKeyDown: (event) => {
                if (!event) return
                if (event.key === 'Enter') { if (typeof event.preventDefault === 'function') event.preventDefault(); actions.commitSlotTitle(slot.id) }
                if (event.key === 'Escape') actions.edit(titleKey, undefined)
              },
            }),
            h('button', {
              type: 'button', className: 'cb-ctl-btn cb-slot-remove', disabled: disabled || slots.length <= 1,
              title: tr('control.slot.remove'), onClick: () => actions.removeSlot(slot.id),
            }, tr('control.slot.remove'))
          ),
          h('div', { className: 'cb-dim' }, tr('control.slot.id') + ' · ' + slot.id),
          h('div', { className: 'cb-slot-editor-row' },
            h('span', { className: 'cb-field-l' }, tr('control.slot.rule')),
            h('select', {
              className: 'cb-select', value: slot.rule, disabled,
              'aria-label': tr('control.slot.rule'),
              onChange: (event) => {
                const next = event && event.target ? event.target.value : event
                if (next && next !== slot.rule) actions.changeSlotRule(slot.id, next)
              },
            }, selectedRule.map(id => h('option', { key: id, value: id }, labelOf('config.rule', id))))
          ),
          sources.length > 0
            ? h('div', { className: 'cb-slot-editor-row' },
                h('span', { className: 'cb-field-l' }, tr('control.slot.sources')),
                h('div', { className: 'cb-srcs' }, sources.map(id => h('label', { className: 'cb-src', key: id },
                  h('input', {
                    type: 'checkbox', checked: chosenSources.includes(id), disabled,
                    onChange: () => actions.toggleSlotSource(slot.id, id),
                  }),
                  labelOf('config.sources', id)
                )))
              )
            : (chosenSources.length === 0 ? h('div', { className: 'cb-srcnone' }, tr('config.sources.none')) : null),
          h('div', { className: 'cb-fields' }, fields.map((field) => {
            const key = prefix + field
            const limit = limits[field] || {}
            const text = hasEdit(key) ? edits[key] : String(slot[field])
            const parsed = Number(text)
            const bad = text !== '' && (!Number.isSafeInteger(parsed) || (Number.isFinite(limit.min) && parsed < limit.min) || (Number.isFinite(limit.max) && parsed > limit.max))
            return h('label', { className: 'cb-field', key: field },
              h('span', { className: 'cb-field-l' }, tr(FIELD_LABEL[field] || field)),
              h('input', {
                className: 'cb-input' + (bad ? ' is-bad' : ''), type: 'number', inputMode: 'numeric',
                min: limit.min, max: limit.max, step: 1, value: text, disabled,
                'aria-invalid': bad ? 'true' : 'false',
                onChange: (event) => { const next = event && event.target ? event.target.value : event; actions.edit(key, next) },
                onBlur: () => actions.commitSlotField(slot.id, field),
                onKeyDown: (event) => {
                  if (!event) return
                  if (event.key === 'Enter') { if (typeof event.preventDefault === 'function') event.preventDefault(); actions.commitSlotField(slot.id, field) }
                  if (event.key === 'Escape') actions.edit(key, undefined)
                },
              })
            )
          }))
        )
      })

      return h('div', { className: 'cb-ctl-row', key: 'slots' },
        h('div', { className: 'cb-ctl-label' },
          h('span', null, tr('control.slots')),
          h('span', { className: 'cb-ctl-val' }, tr('slots.count', { n: slots.length }))
        ),
        h('div', { className: 'cb-note' }, tr('control.slots.hint')),
        h('div', { className: 'cb-slot-editors' }, editors),
        h('button', {
          type: 'button', className: 'cb-ctl-btn cb-slot-add', disabled: disabled || slots.length >= slotLimit,
          onClick: actions.addSlot,
        }, tr('control.slot.add'))
      )
    }

    /**
     * The on-panel switch + settings block. Its edit/save state stays in
     * Panel; only its open/closed flag comes from the fold store.
     */
    function Controls(props) {
      const tr = props.tr
      const ctl = props.ctl
      const busy = props.busy
      const note = props.note
      const edits = props.edits
      const actions = props.actions
      const open = useFold('controls')
      const onToggle = () => toggleFold('controls')

      const head = foldHead(tr, { id: 'controls', title: tr('control.title'), open, onToggle })

      if (ctl.phase === 'loading') {
        return h('section', { className: 'cb-panel cb-control' }, head,
          open ? h('div', { className: 'cb-foldbody', id: 'cb-fold-body-controls' }, h('div', { className: 'cb-note' }, tr('control.loading'))) : null)
      }
      if (ctl.phase === 'error') {
        return h('section', { className: 'cb-panel cb-control' }, head,
          open ? h('div', { className: 'cb-foldbody', id: 'cb-fold-body-controls' },
            h('div', { className: 'cb-note is-err' }, tr('control.loadFailed') + '：' + ctl.error),
            h('button', { type: 'button', className: 'cb-ctl-btn', onClick: actions.reload, disabled: busy }, tr('control.retry'))
          ) : null
        )
      }
      if (ctl.phase !== 'ready' || ctl.data === null) {
        // Idle (the effect has not run yet) or no data: draw nothing but the
        // static frame, so tests and first paints stay calm.
        return h('section', { className: 'cb-panel cb-control' }, head)
      }

      const data = ctl.data
      const config = data.config || {}
      const disabled = busy || data.writable === false
      const scope = typeof config.scope === 'string' ? config.scope : 'slot'
      const enabled = config.enabled !== false
      const rules = Array.isArray(data.rules) ? data.rules.filter(id => id !== 'blank') : []
      const fields = NUMERIC_FIELDS[scope] || []
      const limits = data.limits || {}
      const readyHead = foldHead(tr, {
        id: 'controls', title: tr('control.title'), open, onToggle,
        summary: tr(enabled ? 'control.on' : 'control.off'),
      })
      const ruleLabel = (id) => {
        const key = 'config.rule.' + id
        const text = tr(key)
        return text === key ? id : text
      }

      const switchButton = h('button', {
        type: 'button', role: 'switch', 'aria-checked': enabled ? 'true' : 'false',
        className: 'cb-switch' + (enabled ? ' is-on' : ''), disabled,
        onClick: () => actions.save({ enabled: !enabled }),
      }, h('i', { 'aria-hidden': true }), tr('control.enabled') + ' · ' + tr(enabled ? 'control.on' : 'control.off'))

      const segments = h('div', { className: 'cb-seg', role: 'group', 'aria-label': tr('control.scope') },
        SCOPE_IDS.map(id => h('button', {
          type: 'button', key: id,
          className: 'cb-segbtn' + (scope === id ? ' is-on' : ''),
          'aria-pressed': scope === id ? 'true' : 'false',
          disabled, title: tr('control.scope.hint.' + id),
          onClick: () => { if (scope !== id) actions.save({ scope: id }) },
        }, tr('config.scope.' + id)))
      )

      const rows = []
      rows.push(h('div', { className: 'cb-ctl-row', key: 'switch' }, switchButton))
      if (!enabled) rows.push(h('div', { className: 'cb-off-banner', key: 'off' }, tr('control.offHint')))

      rows.push(h('div', { className: 'cb-ctl-row', key: 'scope' },
        h('div', { className: 'cb-ctl-label' }, h('span', null, tr('control.scope')),
          h('span', { className: 'cb-ctl-val' }, tr('config.scope.' + scope))),
        segments,
        h('div', { className: 'cb-note' }, tr('control.scope.hint.' + scope))
      ))

      if (scope === 'multi') {
        rows.push(renderSlotEditors({ tr, data, config, edits, actions, disabled }))
      } else if (scope === 'blank') {
        rows.push(h('div', { className: 'cb-ctl-row', key: 'rule' },
          h('div', { className: 'cb-ctl-label' }, h('span', null, tr('control.rule'))),
          h('div', { className: 'cb-note' }, tr('control.rule.none'))
        ))
      } else if (rules.length > 0) {
        rows.push(h('div', { className: 'cb-ctl-row', key: 'rule' },
          h('div', { className: 'cb-ctl-label' }, h('span', null, tr('control.rule'))),
          h('select', {
            className: 'cb-select', value: config.rule, disabled,
            onChange: (event) => { const next = event && event.target ? event.target.value : event; if (next && next !== config.rule) actions.save({ rule: next }) },
          }, rules.map(id => h('option', { key: id, value: id }, ruleLabel(id))))
        ))
      }

      if (scope !== 'multi' && fields.length > 0) {
        rows.push(h('div', { className: 'cb-fields', key: 'fields' },
          fields.map((field) => {
            const limit = limits[field] || {}
            const text = Object.prototype.hasOwnProperty.call(edits, field) ? edits[field] : String(config[field])
            const parsed = Number(text)
            const bad = text !== '' && (!Number.isSafeInteger(parsed) || (Number.isFinite(limit.min) && parsed < limit.min) || (Number.isFinite(limit.max) && parsed > limit.max))
            return h('label', { className: 'cb-field', key: field },
              h('span', { className: 'cb-field-l' }, tr(FIELD_LABEL[field] || field)),
              h('input', {
                className: 'cb-input' + (bad ? ' is-bad' : ''), type: 'number', inputMode: 'numeric',
                min: limit.min, max: limit.max, step: 1, value: text, disabled,
                'aria-invalid': bad ? 'true' : 'false',
                onChange: (event) => { const next = event && event.target ? event.target.value : event; actions.edit(field, next) },
                onBlur: () => { actions.commit(field) },
                onKeyDown: (event) => {
                  if (!event) return
                  if (event.key === 'Enter') { if (typeof event.preventDefault === 'function') event.preventDefault(); actions.commit(field) }
                  if (event.key === 'Escape') actions.edit(field, undefined)
                },
              })
            )
          })
        ))
      }

      const noteTone = note === null ? '' : note.tone === 'ok' ? ' is-ok' : ' is-err'
      rows.push(h('div', { className: 'cb-ctl-actions', key: 'note' },
        h('div', { className: 'cb-note' + noteTone, role: 'status' }, note !== null
          ? note.text
          : (data.writable === false ? tr('control.notWritable') : tr('control.hint'))),
        busy ? h('span', { className: 'cb-dim' }, tr('control.saving')) : null
      ))

      return h('section', { className: 'cb-panel cb-control' }, readyHead,
        open ? h('div', { className: 'cb-ctl-body', id: 'cb-fold-body-controls' }, rows) : null)
    }

    /* ------------------------------------------------------------------ *
     * The panel
     * ------------------------------------------------------------------ */

    function Panel(props) {
      const tr = typeof props.t === 'function' ? props.t : props.tr
      const state = typeof props.useProjection === 'function' ? props.useProjection(PROJECTION_KEY) : undefined
      const slot = state && state.slot ? state.slot : null
      const [ctl, setCtl] = React.useState({ phase: 'idle' })
      const [busy, setBusy] = React.useState(false)
      const [note, setNote] = React.useState(null)
      const [edits, setEdits] = React.useState({})
      const [reloadTick, setReloadTick] = React.useState(0)
      const useEffect = typeof React.useEffect === 'function' ? React.useEffect : () => {}
      useEffect(() => {
        let alive = true
        if (typeof fetch !== 'function') {
          setCtl({ phase: 'error', error: 'fetch is not available' })
          return () => { alive = false }
        }
        setCtl(previous => previous.phase === 'ready' ? previous : { phase: 'loading' })
        controlRequest('/state').then(
          (data) => { if (alive) setCtl(data && data.ok === true ? { phase: 'ready', data } : { phase: 'error', error: 'bad state payload' }) },
          (error) => { if (alive) setCtl({ phase: 'error', error: errorText(error) }) },
        )
        return () => { alive = false }
      }, [reloadTick])

      const live = ctl.phase === 'ready' && ctl.data && ctl.data.config ? ctl.data.config : null
      const config = live !== null ? live : (state && state.config ? state.config : null)
      const scopeName = config !== null && typeof config.scope === 'string' ? config.scope : 'slot'
      const multiScope = scopeName === 'multi'
      const configuredSlots = config !== null && Array.isArray(config.slots) ? config.slots : []
      const recordMap = state && state.slots && typeof state.slots === 'object' ? state.slots : {}
      const activeSlots = multiScope
        ? configuredSlots.map((definition) => ({ definition, slot: recordMap[definition.id] || null }))
        : []
      const activeSeqs = new Set(activeSlots.filter(item => item.slot !== null).map(item => item.slot.seq))
      const usedMulti = activeSlots.reduce((total, item) => total + (item.slot ? Number(item.slot.chars) || 0 : 0), 0)
      const budgetFromConfig = config
        ? (Number.isFinite(config.budget) ? config.budget : config.maxChars) || 0
        : 0
      const budget = config ? budgetFromConfig : 0
      const maxChars = budget
      const percent = maxChars > 0
        ? (multiScope ? usedMulti / maxChars : slot ? slot.chars / maxChars : 0)
        : 0
      const history = state && Array.isArray(state.history) ? state.history : []
      const maxHist = history.reduce((max, row) => Math.max(max, row.chars || 0), 1)
      const wholeScope = scopeName === 'whole'
      const disabledNow = config !== null && config.enabled === false
      const wholeChecks = wholeScope && state && Number.isSafeInteger(state.wholeChecks) && state.wholeChecks > 0
        ? state.wholeChecks
        : 0
      const wholeRows = history.filter(row => row && row.scope === 'whole')
      const wholeInputs = state && Number.isFinite(Number(state.inputs)) ? Math.max(0, Number(state.inputs)) : 0
      // v5 records each pass. Older logs only contain the per-node rewrites, so
      // fall back to the rows we can see there (and to inputs for a no-write log).
      const wholeRewrites = Math.max(
        wholeChecks > 0 ? Math.max(0, Number(state.wholeRewrites) || 0) : 0,
        wholeRows.length,
      )
      const lastWhole = state && state.lastWhole && typeof state.lastWhole === 'object' ? state.lastWhole : null
      const wholeMessages = lastWhole !== null && Array.isArray(lastWhole.messages) && lastWhole.messages.length > 0
        ? lastWhole.messages
        : null
      const wholeSeen = wholeScope && (wholeChecks > 0 || wholeRewrites > 0 || (!disabledNow && wholeInputs > 0))
      const wholeLive = wholeSeen && !disabledNow
      const wholeSummary = wholeRewrites > 0
        ? tr('whole.summary.rewritten', { n: wholeRewrites })
        : tr('whole.summary.kept')
      const helpPrefix = scopeName === 'blank'
        ? 'help.blank'
        : scopeName === 'whole'
          ? 'help.whole'
          : multiScope
            ? 'help.multi'
            : 'help'
      const blankScope = scopeName === 'blank'
      const percentText = blankScope ? '—' : Math.round(Math.max(0, Math.min(1, percent)) * 100) + '%'

      // Which panels this state actually shows — "expand all" must only touch those.
      const visibleIds = state === undefined
        ? ['controls', 'help', 'empty']
        : slot === null
          ? wholeScope && wholeSeen
            ? (wholeRows.length > 0
                ? ['controls', 'help', 'core', 'sections', 'history', 'config']
                : ['controls', 'help', 'core', 'sections', 'config'])
            : (multiScope ? ['controls', 'help', 'empty', 'slots', 'config'] : ['controls', 'help', 'empty', 'config'])
          : multiScope
            ? ['controls', 'help', 'core', 'slots', 'history', 'config']
            : ['controls', 'help', 'core', 'slot', 'sections', 'history', 'config']
      const toolbar = h(FoldToolbar, { tr, ids: visibleIds })

      const save = (patch) => {
        if (busy) return
        setBusy(true)
        setNote(null)
        controlRequest('/config', { patch }).then((result) => {
          if (result && result.ok === true) {
            setCtl(previous => previous.phase === 'ready'
              ? { phase: 'ready', data: Object.assign({}, previous.data, { config: result.config, raw: result.raw }) }
              : previous)
            setEdits({})
            setNote({ tone: 'ok', text: tr('control.saved') })
          } else {
            setNote({ tone: 'err', text: tr('control.saveFailed') + '：' + ((result && result.message) || 'unknown error') })
          }
          setBusy(false)
        }, (error) => {
          setNote({ tone: 'err', text: tr('control.saveFailed') + '：' + errorText(error) })
          setBusy(false)
        })
      }
      const actions = {
        reload: () => setReloadTick(tick => tick + 1),
        save,
        edit: (field, value) => {
          setEdits((previous) => {
            const next = Object.assign({}, previous)
            if (value === undefined) delete next[field]
            else next[field] = String(value)
            return next
          })
        },
        commit: (field) => {
          if (busy) return
          const raw = Object.prototype.hasOwnProperty.call(edits, field) ? edits[field] : undefined
          if (raw === undefined) return
          const base = live !== null ? live : config
          const value = Number(String(raw).trim())
          const limit = (ctl.data && ctl.data.limits && ctl.data.limits[field]) || {}
          const bad = String(raw).trim() === '' || !Number.isSafeInteger(value)
            || (Number.isFinite(limit.min) && value < limit.min) || (Number.isFinite(limit.max) && value > limit.max)
          if (bad) {
            setNote({ tone: 'err', text: tr('control.saveFailed') + '：' + field + ' ' + (Number.isFinite(limit.min) ? limit.min + '–' + limit.max : '') })
            return
          }
          if (base !== null && base[field] === value) {
            setEdits((previous) => { const next = Object.assign({}, previous); delete next[field]; return next })
            return
          }
          const patch = {}
          patch[field] = value
          save(patch)
        },
        commitSlotTitle: (id) => {
          if (busy) return
          const key = 'slot.' + id + '.title'
          if (!Object.prototype.hasOwnProperty.call(edits, key)) return
          const base = live !== null ? live : config
          const slots = Array.isArray(base?.slots) ? base.slots : []
          const slot = slots.find(item => item.id === id)
          if (slot === undefined) return
          const title = String(edits[key]).trim()
          const max = ctl.data && ctl.data.slotLimit && Number.isFinite(ctl.data.slotLimit.titleMax) ? ctl.data.slotLimit.titleMax : 80
          if (title.length === 0 || title.length > max || /[\r\n]/.test(title)) {
            setNote({ tone: 'err', text: tr('control.saveFailed') + '：' + tr('control.slot.badTitle', { n: max }) })
            return
          }
          if (title === slot.title) {
            setEdits((previous) => { const next = Object.assign({}, previous); delete next[key]; return next })
            return
          }
          save({
            slots: slots.map(item => item.id === id
              ? Object.assign({}, item, { title, sources: [...item.sources] })
              : Object.assign({}, item, { sources: [...item.sources] })),
          })
        },
        commitSlotField: (id, field) => {
          if (busy) return
          const key = 'slot.' + id + '.' + field
          if (!Object.prototype.hasOwnProperty.call(edits, key)) return
          const base = live !== null ? live : config
          const slots = Array.isArray(base?.slots) ? base.slots : []
          const slot = slots.find(item => item.id === id)
          if (slot === undefined) return
          const raw = edits[key]
          const value = Number(String(raw).trim())
          const limit = (ctl.data && ctl.data.limits && ctl.data.limits[field]) || {}
          const bad = String(raw).trim() === '' || !Number.isSafeInteger(value)
            || (Number.isFinite(limit.min) && value < limit.min) || (Number.isFinite(limit.max) && value > limit.max)
          if (bad) {
            setNote({ tone: 'err', text: tr('control.saveFailed') + '：' + field + ' ' + (Number.isFinite(limit.min) ? limit.min + '–' + limit.max : '') })
            return
          }
          if (slot[field] === value) {
            setEdits((previous) => { const next = Object.assign({}, previous); delete next[key]; return next })
            return
          }
          save({
            slots: slots.map(item => Object.assign({}, item, {
              sources: [...item.sources],
              ...(item.id === id ? { [field]: value } : {}),
            })),
          })
        },
        changeSlotRule: (id, rule) => {
          if (busy) return
          const base = live !== null ? live : config
          const slots = Array.isArray(base?.slots) ? base.slots : []
          save({
            slots: slots.map(item => Object.assign({}, item, {
              sources: [...item.sources], ...(item.id === id ? { rule } : {}),
            })),
          })
        },
        toggleSlotSource: (id, sourceId) => {
          if (busy) return
          const base = live !== null ? live : config
          const slots = Array.isArray(base?.slots) ? base.slots : []
          save({
            slots: slots.map((item) => {
              const nextSources = Array.isArray(item.sources) ? [...item.sources] : []
              if (item.id === id) {
                const index = nextSources.indexOf(sourceId)
                if (index >= 0) nextSources.splice(index, 1)
                else nextSources.push(sourceId)
              }
              return Object.assign({}, item, { sources: nextSources })
            }),
          })
        },
        removeSlot: (id) => {
          if (busy) return
          const base = live !== null ? live : config
          const slots = Array.isArray(base?.slots) ? base.slots : []
          if (slots.length <= 1) {
            setNote({ tone: 'err', text: tr('control.slot.atLeastOne') })
            return
          }
          save({ slots: slots.filter(item => item.id !== id).map(item => Object.assign({}, item, { sources: [...item.sources] })) })
        },
        addSlot: () => {
          if (busy) return
          const base = live !== null ? live : config
          const slots = Array.isArray(base?.slots) ? base.slots : []
          const limit = ctl.data && ctl.data.slotLimit && Number.isFinite(ctl.data.slotLimit.max) ? ctl.data.slotLimit.max : 8
          if (slots.length >= limit) {
            setNote({ tone: 'err', text: tr('control.slot.max', { n: limit }) })
            return
          }
          const usedIds = new Set(slots.map(item => item.id))
          let ordinal = 1
          while (usedIds.has('slot-' + ordinal)) ordinal += 1
          const defaults = ctl.data && ctl.data.defaults && Array.isArray(ctl.data.defaults.slots) ? ctl.data.defaults.slots : []
          const template = defaults.find(item => item.rule === 'keyword') || defaults[0] || slots[0]
          if (template === undefined) return
          const next = Object.assign({}, template, {
            id: 'slot-' + ordinal,
            title: tr('control.slot.newTitle', { n: ordinal }),
            rule: 'keyword',
            sources: Array.isArray(template.sources) ? [...template.sources] : [],
          })
          save({ slots: [...slots.map(item => Object.assign({}, item, { sources: [...item.sources] })), next] })
        },
      }
      const controls = h(Controls, {
        tr, ctl, busy, note, edits, actions,
      })

      const help = foldSection(tr, {
        id: 'help', title: tr('help.title'),
        className: 'cb-helpbox', bodyClass: 'cb-help',
      },
        h('p', null, tr(helpPrefix + '.p1')),
        h('p', null, tr(helpPrefix + '.p2')),
        h('p', null, tr(helpPrefix + '.p3'))
      )

      const liveNow = slot !== null || wholeLive
      const head = h('div', { className: 'cb-top' },
        h('div', { className: 'cb-brand' },
          h(Glyph, { className: 'cb-glyph', tone: 'var(--cb-accent)' }),
          h('div', null,
            h('div', { className: 'cb-title' }, tr('head.title')),
            h('div', { className: 'cb-sub' }, tr('head.subtitle'))
          )
        ),
        h('div', { className: 'cb-live' + (liveNow && !disabledNow ? '' : ' is-dim') },
          h('span', { className: 'cb-dot' }),
          tr(disabledNow ? 'status.off' : liveNow ? 'status.live' : 'status.dim')
        )
      )

      const scopeText = (value) => {
        const key = 'config.scope.' + (value || 'slot')
        const text = tr(key)
        return text === key ? String(value || 'slot') : text
      }
      const configPanel = foldSection(tr, {
        id: 'config', title: tr('config.title'),
        summary: config !== null ? scopeText(scopeName) : null,
        className: 'cb-config',
      }, configChips(config, tr))

      // Built before the early returns: a fresh multi-slot session has no
      // snapshot yet but still needs its configured lanes on screen.
      const multiSlotPanel = multiScope
        ? foldSection(tr, {
            id: 'slots', title: tr('slots.title'),
            summary: tr('slots.count', { n: configuredSlots.length }),
            className: 'cb-slot cb-slots-panel',
          },
            h('div', { className: 'cb-slotcards' },
              activeSlots.map(item => h(SlotCard, {
                key: item.definition.id,
                tr,
                id: item.definition.id,
                title: item.definition.title,
                definition: item.definition,
                budget: slotBudgetOf(item.definition),
                slot: item.slot,
              }))
            )
          )
        : null

      if (state === undefined) {
        return h('div', { className: 'cb-root', role: 'region', 'aria-label': tr('head.aria') },
          head,
          toolbar,
          controls,
          foldSection(tr, {
            id: 'empty', title: tr('offline.title'),
          },
            h('div', { className: 'cb-empty-body' }, tr('offline.body'))
          ),
          help
        )
      }

      // Whole rebuild is not one replaceable snapshot: telemetry records one
      // row per changed message and keeps `slot` null on purpose. Treat a
      // recorded pass (or an older whole-only log with human inputs) as active
      // instead of falling through to the "nothing built yet" empty state.
      if (slot === null && wholeScope && wholeSeen) {
        const wholeStats = []
        if (wholeChecks > 0) {
          wholeStats.push(h(Stat, { key: 'checks', label: tr('whole.stat.checks'), value: wholeChecks }))
        }
        wholeStats.push(h(Stat, { key: 'rewrites', label: tr('whole.stat.rewrites'), value: wholeRewrites }))
        wholeStats.push(h(Stat, { key: 'inputs', label: tr('stat.inputs'), value: wholeInputs }))
        const lastCounts = lastWhole === null ? null : {
          rewritten: Math.max(0, Number(lastWhole.rewritten) || 0),
          kept: Math.max(0, Number(lastWhole.kept) || 0),
          omitted: Math.max(0, Number(lastWhole.omitted) || 0),
        }
        const wholeCore = foldSection(tr, {
          id: 'core', title: tr('whole.title'),
          summary: wholeSummary,
          className: 'cb-core',
        },
          h('div', { className: 'cb-stats cb-whole-stats' }, wholeStats),
          lastCounts !== null ? h('div', { className: 'cb-hint cb-wholelast' }, tr('whole.last', lastCounts)) : null,
          h('div', { className: 'cb-hint cb-corehint' }, tr(wholeRewrites > 0 ? 'whole.hint.rewritten' : 'whole.hint.kept'))
          )
        const wholeMax = wholeRows.reduce((max, row) => Math.max(max, row.chars || 0), 1)
        const wholeMessageItems = (wholeMessages ?? [])
          .filter(item => item !== null && typeof item === 'object')
        const wholeMessagesKey = lastWhole !== null && lastWhole.seq !== undefined ? String(lastWhole.seq) : 'whole'
        const wholeMessagesPanel = foldSection(tr, {
          id: 'sections', title: tr('whole.messages.title'),
          summary: wholeMessages !== null ? tr('whole.messages.count', { n: wholeMessageItems.length }) : null,
          className: 'cb-sections', toggleClass: 'cb-sections-toggle',
        },
          wholeMessages !== null && wholeMessageItems.length > 0
            ? h(WholeMessageList, {
                key: wholeMessagesKey, messages: wholeMessageItems, tr, sessionId: props.sessionId,
                idPrefix: 'whole-' + wholeMessagesKey,
              })
            : h('div', { className: 'cb-note' }, tr('whole.messages.legacy')),
          h('div', { className: 'cb-hint' }, tr('whole.messages.hint'))
        )
        const wholeHistory = wholeRows.length > 0
          ? foldSection(tr, {
              id: 'history', title: tr('history.title.whole'),
              summary: '#' + wholeRows[0].seq + ' → #' + wholeRows[wholeRows.length - 1].seq,
              className: 'cb-history',
            },
              h('div', { className: 'cb-spark' },
                wholeRows.map((row, index) => h('span', {
                  key: row.seq,
                  className: 'cb-sparkcol' + (row.mode === 'replace' ? ' is-replace' : '') + (index === wholeRows.length - 1 ? ' is-now' : ''),
                  title: '#' + row.seq + ' · ' + row.chars + ' · ' + row.mode,
                }, h('i', { style: { height: Math.max(6, Math.round(100 * (row.chars || 0) / wholeMax)) + '%' } })))
              ),
              h('div', { className: 'cb-hint' }, tr('history.hint.whole'))
            )
          : null
        return h('div', { className: 'cb-root', role: 'region', 'aria-label': tr('head.aria') },
          head, toolbar, controls, help, wholeCore, wholeMessagesPanel, wholeHistory, configPanel
        )
      }

      if (slot === null) {
        return h('div', { className: 'cb-root', role: 'region', 'aria-label': tr('head.aria') },
          head,
          toolbar,
          controls,
          foldSection(tr, {
            id: 'empty', title: tr('empty.title'),
          },
            h('div', { className: 'cb-empty-body' }, tr(multiScope ? 'empty.body.multi' : 'empty.body'))
          ),
          multiSlotPanel,
          configPanel,
          help
        )
      }

      const core = foldSection(tr, {
        id: 'core', title: tr('core.title'),
        summary: blankScope ? tr('gauge.blank') : percentText,
        className: 'cb-core',
      },
        h('div', { className: 'cb-corerow' },
          h('div', { className: 'cb-ringwrap' },
            h(Ring, { percent }),
            h('div', { className: 'cb-ringcenter' },
              h('span', { className: 'cb-ringnum' }, percentText),
              h('span', { className: 'cb-ringlabel' }, tr(blankScope ? 'gauge.blank' : 'gauge.caption'))
            )
          ),
          h('div', { className: 'cb-stats' },
            h(Stat, { label: tr('stat.builds'), value: state.builds }),
            h(Stat, { label: tr('stat.inputs'), value: state.inputs }),
            h(Stat, { label: tr('stat.replaces'), value: state.replaces }),
            h(Stat, { label: tr('stat.appends'), value: state.appends })
          )
        ),
        h('div', { className: 'cb-hint cb-corehint' }, tr(blankScope ? 'gauge.blank.hint' : multiScope ? 'gauge.multi.hint' : 'gauge.hint'))
      )

      if (multiScope) {
        const multiHistory = foldSection(tr, {
          id: 'history', title: tr('history.title'),
          summary: history.length > 0 ? '#' + history[0].seq + ' → #' + history[history.length - 1].seq : tr('history.empty'),
          className: 'cb-history',
        },
          h('div', { className: 'cb-spark' },
            history.map(row => h('span', {
              key: row.seq,
              className: 'cb-sparkcol' + (row.mode === 'replace' ? ' is-replace' : '') + (activeSeqs.has(row.seq) ? ' is-now' : ''),
              title: '#' + row.seq + ' · ' + (row.slotTitle || row.slotId || '') + ' · ' + row.chars + ' · ' + row.mode,
            }, h('i', { style: { height: Math.max(6, Math.round(100 * row.chars / maxHist)) + '%' } })))
          ),
          h('div', { className: 'cb-hint' }, tr('history.hint.multi'))
        )
        return h('div', { className: 'cb-root', role: 'region', 'aria-label': tr('head.aria') },
          head, toolbar, controls, help, core, multiSlotPanel, multiHistory, configPanel
        )
      }

      const replaced = slot.mode === 'replace'
      const whole = slot.scope === 'whole' || slot.scope === 'blank'
      const blank = slot.scope === 'blank'
      const sections = Array.isArray(slot.sections) ? slot.sections : []
      const maxSectionChars = sections.reduce((max, s) => Math.max(max, s.chars || 0), 1)

      const slotPanel = foldSection(tr, {
        id: 'slot', title: tr('slot.title'),
        summary: h('span', { className: 'cb-badge' }, tr('slot.seq', { seq: slot.seq })),
        className: 'cb-slot', bodyClass: 'cb-slot-body',
      },
        h('div', { className: 'cb-digest' },
          h('b', null, tr('slot.digest')),
          slot.digest || '—'
        ),
        h('div', { className: 'cb-hint' }, tr('slot.digest.hint')),
        h('div', { className: 'cb-slotrow' },
          h('span', { className: 'cb-mode' + (replaced ? ' is-replace' : '') }, tr(blank ? 'slot.mode.blank' : whole ? 'slot.mode.whole' : replaced ? 'slot.mode.replace' : 'slot.mode.append')),
          h('span', { className: 'cb-chars' }, blank ? tr('slot.chars.only', { used: slot.chars }) : tr('slot.chars', { used: slot.chars, max: maxChars })),
          h('span', { className: 'cb-from' }, whole && slot.superseded > 0
            ? tr('slot.superseded', { n: slot.superseded })
            : replaced && slot.replacedSeq !== null && slot.replacedSeq !== undefined
              ? tr('slot.from', { seq: slot.replacedSeq })
              : tr('slot.first'))
        ),
        blank ? null : h('div', { className: 'cb-bar' }, h('i', { style: { width: Math.min(100, Math.round(percent * 100)) + '%' } }))
      )

      const sectionsPanel = foldSection(tr, {
        id: 'sections', title: tr('sections.title'),
        summary: tr('sections.count', { n: sections.length }),
        className: 'cb-sections', toggleClass: 'cb-sections-toggle',
      },
          h(SectionList, { key: slot.seq, sections, maxChars: maxSectionChars }),
          h('div', { className: 'cb-hint' }, tr('sections.hint'))
      )

      const historyPanel = foldSection(tr, {
        id: 'history', title: tr('history.title'),
        summary: history.length > 0 ? '#' + history[0].seq + ' → #' + history[history.length - 1].seq : tr('history.empty'),
        className: 'cb-history',
      },
        h('div', { className: 'cb-spark' },
          history.map(row => h('span', {
            key: row.seq,
            className: 'cb-sparkcol' + (row.mode === 'replace' ? ' is-replace' : '') + (row.seq === slot.seq ? ' is-now' : ''),
            title: '#' + row.seq + ' · ' + row.chars + ' · ' + row.mode,
          }, h('i', { style: { height: Math.max(6, Math.round(100 * row.chars / maxHist)) + '%' } })))
        ),
        h('div', { className: 'cb-hint' }, tr('history.hint'))
      )

      return h('div', { className: 'cb-root', role: 'region', 'aria-label': tr('head.aria') },
        head, toolbar, controls, help, core, slotPanel, sectionsPanel, historyPanel, configPanel
      )
    }

    function TabTitle(props) {
      const t = props.t
      const text = typeof t === 'function' ? t('tab.title') : 'Context builder'
      return h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } }, h(Glyph, { size: 14 }), text)
    }

    /* ------------------------------------------------------------------ *
     * Client plugin
     * ------------------------------------------------------------------ */

    const inject = ['slots', 'locale']

    function apply(ctx) {
      const slots = ctx.get('slots')
      if (slots === undefined) return

      ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'context-builder: dictionaries')
      const bound = ctx.locale.bind(NS)
      const tr = (key, vars) => {
        let text = typeof bound === 'function' ? bound(key) : key
        if (typeof text !== 'string') text = key
        if (vars) for (const name of Object.keys(vars)) text = text.split('{' + name + '}').join(String(vars[name]))
        return text
      }

      ctx.effect(() => {
        const tag = document.createElement('style')
        tag.dataset.plugin = 'dsh-context-builder'
        tag.textContent = CSS
        document.head.appendChild(tag)
        return () => { tag.remove() }
      }, 'dsh-context-builder: panel styles')

      // Tab type + body + chip title.
      ctx.inject(['sidebarRightTabs', 'sidebarRight'], (scope) => {
        const tabs = scope.get('sidebarRightTabs')
        const right = scope.get('sidebarRight')
        if (tabs === undefined || right === undefined) return

        scope.effect(() => tabs.register({
          id: TAB_ID,
          kind: TAB_KIND,
          priority: 'extension',
          title: () => tr('tab.title'),
          guide: [{
            id: 'context-builder',
            order: 55,
            title: () => tr('tab.title'),
            description: () => tr('tab.guide'),
          }],
        }), 'dsh-context-builder: right-column tab type')

        // Header chip: reveal the tab, or collapse the column when it is already the one on screen.
        const Trigger = () => h('button', {
          type: 'button',
          className: 'cb-trigger',
          title: tr('trigger.title'),
          onClick: () => {
            const active = right.active()
            if (active !== undefined && active.kind === TAB_KIND && right.isExpanded()) {
              right.toggleExpanded()
              return
            }
            right.openTab(TAB_KIND, { revealIfOpened: true })
          },
        }, h(Glyph, { size: 14 }), tr('trigger.title'))

        scope.slots.inject('conversation.session.header.utilities', () => scope.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'context-builder-trigger',
          order: 20,
          label: () => tr('trigger.title'),
        }, Trigger))
      })

      slots.inject('sidebar.right.pane.tab', () => slots.register({
        name: 'sidebar.right.pane.tab',
        key: TAB_ID,
        locale: NS,
      }, (props) => h(Panel, Object.assign({}, props, { tr: props.tr || tr }))))

      slots.inject('sidebar.right.pane.tab.title', () => slots.register({
        name: 'sidebar.right.pane.tab.title',
        key: TAB_ID,
        locale: NS,
      }, TabTitle))
    }

    return { name: 'dsh-context-builder', inject, apply }
  },
})
