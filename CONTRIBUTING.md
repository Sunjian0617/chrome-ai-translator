# 贡献指南

感谢你愿意改进 AI 上下文翻译。这个项目目前保持轻量：Chrome Manifest V3、TypeScript、原生 HTML/CSS、Vitest。

## 开发流程

1. Fork 本仓库并创建功能分支。
2. 安装依赖：

   ```bash
   npm install
   ```

3. 修改代码后运行验证：

   ```bash
   npm test
   npm run typecheck
   npm run build
   ```

4. 如果修改了图标源文件，重新导出图标：

   ```bash
   npm run icons
   ```

## 提交建议

- 不要提交 API 密钥、个人配置、浏览器本地存储、构建产物或调试截图。
- 保持权限最小化，新增权限时请在 README 和隐私说明中解释用途。
- 用户可见文案优先使用中文，并同步更新相关测试。
- 涉及模型请求、缓存、快捷键、DOM 插入的修改，需要补充对应测试。

## 报告问题

提交 issue 时建议说明：

- Chrome 版本和操作系统。
- 扩展版本或提交号。
- 使用的模型供应商类型。
- 触发步骤、预期结果和实际结果。
- 控制台错误截图或文字，注意隐藏 API 密钥。
