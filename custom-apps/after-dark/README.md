# After Dark

Float 自定义 APP：为明确成年的虚构角色生成并保存私密论坛帖子、私人日记和愿望记录。

## 安装

部署后访问 `/api/custom-apps/after-dark` 下载 `after-dark.zip`，再在 Float 的应用市场/本机应用管理中导入。首次打开时选择角色和内容强度，之后内容只保存在该 APP 的私有数据库中。

## 文件

- `manifest.json`：权限和应用入口。
- `presets.json`：成人私密内容的角色生成规则。
- `index.html`：完整界面与生成、收藏、删除逻辑。
- `icon.svg`：应用图标。

## 数据与请求

- 每次点击生成只请求一条内容。
- 角色人设、用户人设、世界书和记忆由 `AiPhone.ai.generate` 的统一生成链路提供。
- 帖子、日记、愿望与设置存储在 APP 私有数据库中；卸载时可选择是否一起删除。
