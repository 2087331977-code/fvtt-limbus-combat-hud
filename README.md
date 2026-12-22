# 边狱巴士战斗视觉辅助 · Limbus Combat HUD

Foundry VTT **v14.371** 战斗视觉和操作模块。提供暗铁、绯红与古金风格的回合指示环、冲击波、边缘闪光、合成机械音效、全客户端回合镜头居中、回合伤害横幅，以及右下角一键结束回合按钮。

## v1.2.1 · 角色攻击特写

从角色卡标题栏的“配置攻击特写”打开编辑器，或在 Studio 中编辑选中指示物的角色（未选中时使用分配给你的角色）。拖入本地图片或浏览服务器文件，拖动平移、滚轮缩放，可水平翻转并为黑色墨边外的辉光选色。预览后点击保存。没有上传权限时会尝试压缩图片并存入角色数据。

当前行动者首次命中、造成伤害或施法时，左上角会播放特写，回合内每次击杀敌人也会触发。600 毫秒内的连续触发（如一击击杀或群攻多杀）合并为一次播放。特写按指示物可见性同步显示。客户端可单独关闭特写或调整停留时间（默认 2200 毫秒）。

## 安装

在 Foundry 的“安装模组”中使用清单地址：

`https://raw.githubusercontent.com/2087331977-code/fvtt-limbus-combat-hud/main/module.json`

也可下载 GitHub Release 的 `module.zip`，解压至 Foundry 用户数据目录的 `Data/modules/fvtt-limbus-combat-hud`。启用模组后，在“模组设置”中配置世界与客户端选项，或打开“边狱战斗控制台”预览效果。

## 功能与限制

- 所有查看同一场景的客户端在回合开始时居中镜头；玩家默认不会定位隐藏战斗员或隐藏 Token。严格视野和始终居中可在世界设置中调整。
- **v1.1.0** 流金斜边黑带以 `TOTAL` 和动态金色数字显示本回合累计伤害。客户端设置「伤害横幅位置」(`bannerPosition`) 可选左上角（默认）或左下角（原版位置）。治疗、临时生命值增加、自伤和已识别的第三方攻击会被排除；可设置只计算敌对阵营目标。
- 使用 Actor 的生命值与临时生命值变化计算伤害。若游戏系统没有标准的 `system.attributes.hp`、`system.hp` 或 `system.health` 数据，横幅不会计数。
- 攻击归因使用 Midi-QOL 与最近的聊天卡片上下文。没有可识别攻击者的直接生命值更改只能按当前回合的非自身伤害计入；复杂反击、持续伤害和其他系统自动化需要系统级适配才能严格归因。
- GM 可选择在所有回合、仅 NPC 回合显示按钮，或隐藏按钮。玩家只在拥有当前战斗员时看到按钮。玩家请求由在线主 GM 校验并推进。

## 本地验证与打包

需要 Python 3.11+；Node.js 可选，在 CI 中会安装以运行 JS 语法及行为测试。

```powershell
python tests/validate_module.py
python tools/package_release.py --verify --install-local
```

输出在 `dist/module.zip` 与 `dist/module.json`。若本地 Foundry 用户数据目录不存在，打包仍完成并输出提示；使用 `--require-local` 让缺少目录变为错误。可通过 `--local-modules-dir` 指定目录，`--bump patch|minor|major` 或 `--set-version` 更新版本，`--repo OWNER/REPOSITORY` 更新发布链接。

Windows 下执行 `deploy.bat -LocalOnly` 只打包并安装本地；`deploy.bat` 会提交、推送 main 并创建版本标签。另支持 `-SkipLocalInstall`、`-Bump`、`-SetVersion`、`-CommitMessage` 和 `-NoTag`。GitHub Actions 在 main 更新时验证并发布 Release。

## 模块 API

`game.limbusCombat` 与模组的 `api` 提供 `triggerPreview`、`simulateDamage`、`resetPreview`、`endMyTurn`、`openStudio`、`getConfig` 和 `refresh`。
