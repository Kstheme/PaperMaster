# Windows 前端验收

[打开逐页截图对照](comparison/index.html)。可切换 11 个实际界面和三个视口，点击截图打开原始 PNG。每组均从相同的业务入口和测试资料进入。桌面、平板和手机布局分别使用 1440×900、820×900 和 390×844 的 Edge 视口。

| 验证 | 结果 | 核对内容 |
|---|---|---|
| 生产构建、现有 Node 测试 | 构建成功，51 项通过 | 读取旧记录、生成和重试、快照、证据和保存协议 |
| Windows Edge 串行场景 | 9 项通过，零跳过 | 导入、文献导航、连接、笔记、方法表和图谱；批注取消与确认；流程、指标、主题、作答、重启与回看 |
| 教学内容 | Draw2Think、Softmax、Adam 通过 | 259° 对应 101°；修改一个分数后核对所有归一化权重；用经 SHA-256 核对的 Adam PDF 验证第 2 页来源 |
| 专注视图 | 8 种组合通过 | 中英文、日夜、480/1600 px；切换内联与展开视图后保留输入、选中步骤和源码定位 |
| 布局 | 改版前后各 33 张截图 | 改版后 33 个页面/宽度组合均通过页级横向溢出检查。源码和宽表可在各自区域内滚动 |

复查发现源码长行曾撑宽整个几何教学页，收紧章节网格的最小列宽后重新采集了全部改版后截图。手机端将显示偏好和文献列表折叠，为题目与作答框留出空间。实验值与单位沿用原记录。

## 复现

在 Windows 安装项目依赖并确保 Microsoft Edge 可用。使用临时资料库和系统分配的端口运行以下命令。第三篇论文用例可通过 PAPERMASTER_REUSE_PDF 指向本地缓存的 arXiv 1412.6980v9 PDF；测试会核对散列。

```powershell
npm run build
npm test
$env:PAPERMASTER_DESIGN_EVIDENCE = Join-Path $env:TEMP 'papermaster-design-captures'
$env:PAPERMASTER_CHECK_LAYOUT = '1'
node --test --test-concurrency=1 browser/component-system.js browser/auxiliary-themes.js browser/explorers.js browser/paper-reuse.js browser/reader-theme.js browser/teaching-samples.js
$env:FIXTURE_LANGUAGE = 'en'
node scripts/verify-focus.mjs
$env:FIXTURE_LANGUAGE = 'zh'
node scripts/verify-focus.mjs
```

## 新组件合入前

- 用键盘走完与指针相同的操作，并检查焦点、当前值、取消和失败后的恢复。
- 在中英文与两套主题下检查正文、标签、禁用和错误状态。逐步解释需要能从文字、符号或位置识别当前步骤。
- 用长代码、宽表、缺失证据和旧版记录核对布局。切换视图后对照输入、草稿和历史快照。
- 独立验算一个输入变化产生的数值，核对图形读数、单位和引用版本。保留输入错误、无结果和无法定位的状态。

## 验证边界

本次使用 Windows Edge、隔离资料库、固定论文样本和可控模型响应。移动和平板使用浏览器视口模拟；实体触屏、读屏软件和真实模型连续生成留待专项验收。Vite 仍报告大于 500 kB 的构建块及依赖内部的指令提示。进一步拆包可先测量打开真实长论文时的加载与渲染耗时。
