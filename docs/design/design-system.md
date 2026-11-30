# PaperMaster Design System

Windows 浏览器中的科研阅读、练习和资料管理共用一套日夜主题。首屏任务是选论文、读正文或继续作答。学术排版用于内容标题；交互标签使用界面字体；等宽字仅用于代码、变量、版本和测量值。

## 令牌与布局

生产入口为 src/design-tokens.css、src/style.css、src/interaction.css 和 src/motion.css。修改角色令牌时同时检查两个主题。

| 角色 | 实现与使用位置 |
|---|---|
| 页面、书架、纸面、输入区 | shell / rail / surface / background / inset。层次优先依靠标题、对齐和章节间距。浮层可使用 elevation-overlay 与 scrim。 |
| 正文与注释 | text、muted；普通文字在其实际背景上至少 4.5:1。accent 表示主操作或步骤，signal 表示当前测量；选择状态同时有文字、线条或图标。 |
| 字体 | display 为本机衬线与中文宋体栈；body-font 为 Segoe UI / 微软雅黑；mono 为 Cascadia Mono / Consolas。公式沿用 KaTeX；原图保留原色。 |
| 间距与尺寸 | space-1/2/3/4/6/8 对应 4/8/12/16/24/32px。gutter 流动；正文以 measure 限宽，图、表、源码可独立占用空间。control 为 44px，辅助输入可更紧凑。 |
| 边缘 | 控件使用 radius-control；局部教学台、回复框、浮层使用 radius-panel；文章章节、步骤与表格优先用细分隔。 |
| 动态 | 触压 110ms，常规切换 180ms，内容入场 260ms，标签定位 300ms。减少动态时关闭位移动画，保留静态的选中标记、数值、焦点和错误提示。 |
| 反馈 | 区域等待使用 status；输入错误就近提示；能重试的生成项保留既有操作；disabled 使用原生语义。避免在流式文本每次增量时抢焦点。 |

## 工作区和组件

宽屏将研究操作与显示偏好分组。文献栏宽度可通过指针拖动、方向键、Home/End 调整；双击恢复默认。空库首页将空间留给导入。各宽度均使用右上角的显示设置图标。弹层内直接选择阅读主题、界面语言和生成语言，Escape 关闭并返回图标。手机文献列表使用独立开关。表格、代码和流程图在其局部容器内滚动。工作台宽窄跟随可用内容宽度，减少页级溢出。

操作按钮使用 Animate UI Button，折叠标题通过 asChild 保留原生 summary 语义；表单复用原生 input、select、range 和 checkbox。有文字说明的图标对辅助技术隐藏，仅图标按钮要有可读名称。标签导航、显示设置弹层和单选组分别使用 Animate UI 的 Tabs、Popover、Toggle Group。日夜切换使用 320ms 整页交叉淡化；首次绘制及减少动效偏好直接采用目标主题。键盘焦点使用可见轮廓；可拖动的数据始终提供键盘调节。导航、折叠、模态、加载和空状态跟随业务使用原来的中英文词条。浮层的关闭与取消走已有保存逻辑。

共享组合层包括 LibraryRail、ReadingCard、EvidenceCard、SourceExcerpt、QuantityBars、DemoFocus。业务层保有自己的作答、补全、来源校验和导航状态。新增控件首先复用语义、样式和现有解释器。存储或网络协议的扩展需要单独的兼容性设计。

[审查与计划](frontend-audit.md) · [完整模块清单](component-inventory.md) · [科研组件与交互协议](knowledge-components.md) · [验收与对比](verification.md)
