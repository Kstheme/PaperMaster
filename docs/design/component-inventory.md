# 前端组件清单

以 dev 的 bd06446 为审查基线。表中列出生产前端每个模块的组件或函数以及本地依赖；CSS、声明式计算器和主题脚本由相应入口加载。

| 模块 | 组件或逻辑 | 直接本地依赖 |
|---|---|---|
| api.js | api, methodDraft, download | — |
| chapter-demo.js | 数据或兼容适配 | — |
| demo-focus.jsx | DemoFocus | ./locale.jsx |
| demo-supplement.jsx | DemoSupplement | ./repository-workbench.jsx, ./locale.jsx |
| evidence-card.jsx | EvidenceCard, EvidenceLinks | ../server/evidence.js, ./locale.jsx |
| first-reading.jsx | firstReadingSkipped, rememberFirstReading, FirstReading | ./api.js, ./locale.jsx |
| formula-lab.jsx | formatReading, calculate, useFormulaSession, FormulaWorkbench, FormulaWorkbenchView, FormulaLab, NumericInput, Geometry, MiniCharts | ../server/interaction-math.js, ./demo-focus.jsx, ./api.js, ./markdown.jsx, ./reading-card.jsx, ./locale.jsx |
| guided-conversation.css | 布局、状态与响应式规则 | — |
| guided-conversation.jsx | TutorMessage, QuestionMessage, Assessment, SavedDemo, Exchange, ConversationHistory, ReplyBox, QuestionDemo, GuidedConversation | ./evidence-card.jsx, ./locale.jsx, ./chapter-demo.js, ./formula-lab.jsx, ./markdown.jsx, ./workbench-fields.jsx, ./guided-conversation.css |
| guided-reading.jsx | initialView, useGuidedViewport, GuidedReading, RouteRevision, reportReadingText, GuidedReport | ./evidence-card.jsx, ./api.js, ./locale.jsx, ./markdown.jsx, ./workbench-fields.jsx, ./guided-conversation.jsx, ./guided-roadmap.jsx, ./guided-workspace.css |
| guided-roadmap.css | 布局、状态与响应式规则 | — |
| guided-roadmap.jsx | GuidedRoadmap | ./locale.jsx, ./guided-roadmap.css |
| guided-workspace.css | 布局、状态与响应式规则 | — |
| highlight-annotation.jsx | usePlacement, HighlightAnnotation | ./api.js, ./locale.jsx |
| illustrations.jsx | Sample | ./markdown.jsx, ./reading-card.jsx, ./locale.jsx |
| interaction-reader.jsx | ReadingFigure, FormulaSource, PinnedExcerpt, ReadingSources, RepositoryReading, ComponentState, AnimatedGraph, FlowMap, ExperimentTable, SourcePreview | ./evidence-card.jsx, ../server/evidence.js, ./demo-supplement.jsx, ../server/reading-figures.js, ../server/chapter-demo.js, ./api.js, ./formula-lab.jsx, ./markdown.jsx, ./reading-card.jsx, ./repository-workbench.jsx, ./locale.jsx |
| interaction.css | 布局、状态与响应式规则 | — |
| legacy-softmax.js | 数据或兼容适配 | — |
| locale.jsx | translate, LocaleProvider, useLocale | — |
| main.jsx | useLibrary, ImportPaper, CodexModelField, OpenCodeModelField, ProviderForm, ToolModelEditor, Connections, StartReading, ImagePreference, Note, RepositoryPanel, JobView, Exercise, App, PaperFacts, PinnedPdf, LanguageSettings | ./api.js, ./markdown.jsx, ./reader.jsx, ./interaction-reader.jsx, ./reading-tools.jsx, ./method-workspace.jsx, ./paper-relationships.jsx, ./workbench-fields.jsx, ./first-reading.jsx, ./zotero-import.jsx, ./guided-reading.jsx, ./zotero-note.jsx, ../server/reading-figures.js, ./locale.jsx, ./reader-theme.jsx, ./style.css, ./interaction.css, ./motion.css |
| markdown.jsx | Markdown | ../server/reading-markdown.js |
| method-groups.js | metaText, groupMethodRecords | ../server/normalize-key.js |
| method-workspace.jsx | effectText, useMethodText, MethodWorkspace, TableEditor, BatchOutcomes, MetaMethodGroup, DeliverIdea, ResultCell, LegacyMethodTable, MethodEvidence, MethodOverview, ReviewedClaims, ExperimentReview, ClaimText, ClaimSources, FieldValue, FieldEdit, Candidate, RowEditor | ./api.js, ./method-groups.js, ./locale.jsx, ./workbench-fields.jsx, ../server/evidence.js, ../server/unverified-effect.js, ../server/method-claims.js |
| motion.css | 布局、状态与响应式规则 | — |
| paper-relationships.css | 布局、状态与响应式规则 | — |
| paper-relationships.jsx | RelatedPapersTabLabel, evidenceHref, SourceEvidence, VersionPicker, RelationshipResults, PaperRelationships | ./api.js, ./locale.jsx, ./paper-relationships.css |
| reader-theme.jsx | useResolvedTheme, ThemeSelector | ./locale.jsx |
| reader.jsx | sectionsWithDraft, Reader, Chapter | ../server/evidence.js, ./evidence-card.jsx, ./illustrations.jsx, ./markdown.jsx, ./api.js, ./workbench-fields.jsx, ./interaction-reader.jsx, ../server/highlight-anchor.js, ./reading-highlights.js, ./highlight-annotation.jsx, ../server/reading-markdown.js, ./locale.jsx, ./formula-lab.jsx, ./repository-workbench.jsx, ./demo-supplement.jsx, ../server/chapter-demo.js |
| reading-card.jsx | Region, ReadingCard | ./evidence-card.jsx, ./locale.jsx |
| reading-highlights.js | markdownTextNodes, offsetOf, markdownTextIn, boundaryOffset, selectionAnchor, selectionBox, scrollToReadingOffset, clearReadingHighlights, paintReadingHighlights, wrapSpan | ../server/highlight-anchor.js |
| reading-tools.jsx | Followups, Turn | ./evidence-card.jsx, ./api.js, ./markdown.jsx, ./locale.jsx, ./workbench-fields.jsx |
| repository-workbench.jsx | RepositoryWorkbench, StepSelector, GeometrySample, QuizOptions | ./formula-lab.jsx, ../server/interaction-math.js, ../server/evidence.js, ./evidence-card.jsx, ./markdown.jsx, ./reading-card.jsx, ./demo-focus.jsx, ./locale.jsx |
| style.css | 布局、状态与响应式规则 | — |
| workbench-fields.jsx | useAction, useConnectionChoice, ConnectionPicker, useCodexCatalog, useToolCatalog, EffortField, EffortInfo, paperMatches | ./api.js, ./locale.jsx |
| zotero-import.jsx | ZoteroImport | ./api.js, ./locale.jsx, ./workbench-fields.jsx |
| zotero-note.jsx | ZoteroNote, NotePreview | ./api.js, ./locale.jsx, ./workbench-fields.jsx |

## 本次新增的共享模块

| 模块 | 直接使用方 | 职责 |
|---|---|---|
| design-tokens.css | style.css、所有工作区的级联样式 | 两种主题的语义颜色、字号、空间和控件尺度 |
| library-rail.jsx | main.jsx | 文献导航、窄屏展开和可键盘调整的分栏 |
| source-excerpt.jsx | interaction-reader.jsx、repository-workbench.jsx | 固定源码行的阅读、定位与局部滚动 |
| quantity-bars.jsx | formula-lab.jsx、interaction-reader.jsx | 同尺度读数、正负零轴和活动量标识 |

按钮和标签页使用 @animate-ui/react。disclosure-trigger.jsx 复用 Button 的 asChild 协议保留原生折叠及键盘操作；reader-theme.jsx 提供主题订阅和可复用的偏好单选组。
