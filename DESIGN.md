# PaperMaster 公共品牌

PaperMaster 面向需要理解论文方法、核对实现和保留研究证据的研究者。英文定位沿用 “Follow a research idea from paper to implementation.” 中文使用「从论文的方法，读到仓库里的实现」。

| 视觉角色 | 规范 |
| --- | --- |
| 标记与字标 | 使用 [论文与代码图标](docs/brand/mark.svg) 和 PaperMaster 名称。[README 横幅](docs/brand/papermaster-hero.svg) 用纸页、量角和记录连接三种研究材料。 |
| 颜色 | 官网和 README 横幅共用奶油纸面 #f8f4eb、象牙白 #fffaf0 和墨色 #262b22。深橄榄 #263b2d 用于主操作及射线，金棕 #896022 用于测量。当前状态同时有标签或控件状态。 |
| 字体 | 英文标题使用本地 Palatino 系衬线字体，中文配宋体。导航与正文使用系统无衬线字体。等宽字体用于代码和读数。 |
| 版式 | 宽屏采用约 1240px 的最大内容宽度和流动留白。先展示真实界面，再给一个可操作的例子。窄屏按阅读、操作、证据的顺序纵向排列。 |
| 截图和图表 | 使用日间主题的真实工作台截图和对应语言的界面，说明样例与功能。几何图同时提供控制、标签和文本读数。论文证据链接保留论文版本与页码，代码链接保留提交、文件和行范围。 |
| 明暗主题与动效 | 官网使用固定奶油白配色。背景光晕保持静止，滚动进度、点击、选中状态和测量读数使用 Animate UI。减少动态时隐藏进度动画，保留即时反馈。README 横幅继续使用自带背景的纸面。 |
| 文案 | 用「调整输入」「核对源码」「保存到主笔记」等实际操作描述能力。中英文共享功能事实、来源与 CTA 顺序。 |

工作台的现有角色、组件和交互规范见 [PaperMaster Design System](docs/design/design-system.md)。

官网源码位于 [site/](site/)。运行 `npm run build:home` 会更新 `docs/index.html` 和 `docs/home-assets/`，供 GitHub Pages 直接使用。
本地可用 `npm run preview:home` 预览静态产物。
