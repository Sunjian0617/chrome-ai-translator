# AI 上下文翻译

AI 上下文翻译是一个 Chrome Manifest V3 扩展，用于通过你自己配置的大模型 API 翻译英文网页、解释中文词句，并在页面中展示双语内容。

项目没有开发者自建后端。API 密钥、模型配置和翻译缓存保存在浏览器本地；只有在你主动触发翻译时，相关文本才会发送到你配置的模型服务。

## 主要功能

- **划词翻译和解释**：选中英文后按触发键进行翻译；选中中文后按触发键进行通俗解释，必要时给出例子。
- **整页双语翻译**：将当前英文网页翻译为原文和中文译文并列展示。
- **快捷触发**：支持插件弹窗、右键菜单、Chrome 命令、划词加按键、网页翻译快捷键。
- **可配置快捷键**：划词触发键支持 `Ctrl`、`Alt`、`Shift`、`Command` 等预设，也支持自定义按键；网页翻译快捷键支持 2 到 3 个按键组合。
- **本地缓存**：已翻译内容会缓存到本地，滚动或页面重建后尽量快速恢复译文。
- **恢复原文**：可以移除扩展插入的译文，恢复页面显示。
- **多供应商支持**：支持 OpenAI、DeepSeek、Gemini、SiliconFlow、MiniMax、Kimi、GLM，以及自定义 OpenAI 兼容接口。

## 隐私和安全

- 不包含开发者后端，开发者不会接收你的文本或 API 密钥。
- API 密钥存储在 Chrome 扩展本地存储中。
- 翻译请求只发送到你选择并配置的模型服务。
- 不会发送 Cookie、浏览历史、账号数据、表单值或完整 HTML。
- 使用第三方模型服务时，请自行确认对应服务的隐私政策和数据处理条款。

更详细说明见 [PRIVACY.md](PRIVACY.md)。

## 权限说明

扩展使用以下权限：

- `activeTab`：在你主动触发翻译时访问当前标签页。
- `storage`：保存模型配置、快捷键设置和本地翻译缓存。
- `contextMenus`：提供右键菜单入口。
- `commands`：支持 Chrome 扩展快捷键。
- `scripting`：在当前页面执行必要的内容脚本。
- `host_permissions`：访问内置模型供应商 API 域名和本地调试接口。
- `optional_host_permissions`：当你配置自定义接口时，向 Chrome 请求对应接口域名权限。

## 本地安装

1. 安装依赖并构建：

   ```bash
   npm install
   npm run build
   ```

2. 打开 Chrome 的 `chrome://extensions`。
3. 开启右上角“开发者模式”。
4. 点击“加载已解压的扩展程序”。
5. 选择本项目生成的 `dist/` 文件夹。
6. 打开扩展设置页，填写模型供应商、API 密钥、模型名称和快捷键。

## 开发

安装依赖：

```bash
npm install
```

运行测试：

```bash
npm test
```

运行类型检查：

```bash
npm run typecheck
```

重新生成图标 PNG：

```bash
npm run icons
```

构建扩展：

```bash
npm run build
```

构建后的可加载扩展位于 `dist/`。`dist/` 是生成产物，不提交到仓库。

## 手工测试页面

加载扩展后，可以在 Chrome 中打开这些本地页面进行测试：

- `test-pages/article.html`
- `test-pages/technical.html`
- `test-pages/abbreviations.html`
- `test-pages/dynamic.html`

可以用插件弹窗执行“翻译当前网页”和“恢复原文”，也可以测试划词触发、复制结果、复制原文和快捷键录入。

## 项目结构

```text
src/background/   后台脚本、模型供应商请求和整页翻译编排
src/content/      内容脚本、划词卡片、页面译文插入和恢复
src/options/      设置页逻辑
src/popup/        插件弹窗逻辑
src/shared/       类型、默认配置、缓存、批处理、提示词和快捷键工具
src/styles/       弹窗、设置页和内容脚本样式
public/           manifest、HTML 页面和图标源文件
tests/            单元测试、行为测试和构建产物检查
test-pages/       本地手工测试页面
scripts/          构建和图标导出脚本
```

## 发布前检查

```bash
npm test
npm run typecheck
npm run build
```

开源仓库不应包含：

- API 密钥或个人模型配置。
- Chrome 本地存储数据。
- `node_modules/`。
- `dist/`、`dist.zip` 或其他构建包。
- 调试截图、Playwright 输出和临时文件。

## 许可证

本项目使用 [MIT License](LICENSE)。
