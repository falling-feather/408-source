# 十只参考形象的宠物动画素材

按负责人提供的十张参考图制作，使用内置 `imagegen` 生成透明像素动画。每只包含待机、开心、进食、睡觉、散步五组动作，每组八帧，共 400 帧、50 条动画。角色名称为讨论称呼，素材 ID 用于区分文件。

[打开动画总览与逐帧检查页](previews/index.html) · [十只待机动画合辑](previews/overview.gif) · [制作提示词](source-prompts-20261022.json) · [生成规格](sprite-manifest.json)

![十只待机动画](previews/overview.gif)

| 形象与素材 ID | 保留特征 | 参考与原图 | 动画预览 |
| --- | --- | --- | --- |
| 树枝伙伴 `branchling` | 分叉树枝、六颗绿叶球、黄色树干斑点 | [参考](branchling-reference.jpg) · [原图](branchling-master.png) | [待机](previews/branchling/idle.gif) |
| 长须乐虫 `cricketbard` | 红色长触角、黑色卷须、深色翅片 | [参考](cricketbard-reference.jpg) · [原图](cricketbard-master.png) | [待机](previews/cricketbard/idle.gif) |
| 蓝尾松鼠 `azuresquirrel` | 白蓝身体、黄色脸颊、巨大卷尾 | [参考](azuresquirrel-reference.jpg) · [原图](azuresquirrel-master.png) | [待机](previews/azuresquirrel/idle.gif) |
| 紫绒臭鼬 `plumskunk` | 四足、紫色毛发、奶白背纹与拱尾 | [参考](plumskunk-reference.jpg) · [原图](plumskunk-master.png) | [待机](previews/plumskunk/idle.gif) |
| 珠甲龙 `pearldragon` | 浅色装甲、粉色肩珠、翼片与长尾 | [参考](pearldragon-reference.jpg) · [原图](pearldragon-master.png) | [待机](previews/pearldragon/idle.gif) |
| 叶冠猿 `leafmonkey` | 高叶冠、白色颈毛、绿色叶尾 | [参考](leafmonkey-reference.jpg) · [原图](leafmonkey-master.png) | [待机](previews/leafmonkey/idle.gif) |
| 晶冠精灵 `crystalfae` | 粉色晶冠、深色面部、白裙与岩石底座 | [参考](crystalfae-reference.png) · [原图](crystalfae-master.png) | [待机](previews/crystalfae/idle.gif) |
| 赤棱龙 `crimsonwyvern` | 红蓝棱片、粉红胸核、分节长尾 | [参考](crimsonwyvern-reference.png) · [原图](crimsonwyvern-master.png) | [待机](previews/crimsonwyvern/idle.gif) |
| 白羽长嘴鸟 `whitecrane` | 白色长颈、红喙红腿、黑色翼尖 | [参考](whitecrane-reference.png) · [原图](whitecrane-master.png) | [待机](previews/whitecrane/idle.gif) |
| 金币宝箱 `coinchest` | 红金箱体、银币盖章、金币中的小灰伙伴 | [参考](coinchest-reference.png) · [原图](coinchest-master.png) | [待机](previews/coinchest/idle.gif) |

晶冠精灵和赤棱龙的 `walk` 为原地漂浮移动，其余角色保留各自的双足、四足或箱体移动方式。宽尾、翼片、触角和树枝按完整轮廓裁切，白色羽毛、浅色身体和深色甲片保持不透明。原图具有真实 RGBA 透明通道；赤棱龙另经同工具调整格间留白，使用的修正提示词保存在配置中。

`runtime/<素材 ID>/` 内含五条 512 × 64 的 RGBA PNG 帧条和一张 64 × 64 封面，共 60 张，可交给现有小程序动画组件使用。`previews/<素材 ID>/` 保存五组放大 GIF；合辑 GIF 和 HTML 只供审阅。预览页可暂停、切换 64／128 像素及逐帧检查，播放时长与小程序组件一致。

在项目根目录重组本包，需要 Python、Pillow 和 Node.js：

```powershell
python -X utf8 scripts/assemble-pet-sprites.py --source-dir design/pets/collections/20261022 --output-dir design/pets/collections/20261022/runtime
```

裁切、透明处理和播放规格由[统一脚本与素材规范](../../README.md)维护。自动回归从目录清单发现本包；实际测试、浏览器播放与视觉复核结果见[验收记录](../../../../doc/03-开发历史.md#27-十只参考宠物动画素材2026-10-22)。

本包保留原图和制作版输出。十只已登记到目录版本 2，并随三卡池接入；正式运行素材由[安装脚本](../../../../scripts/install-pet-assets.py)导出到小程序，名称、所属卡池和权重以[宠物目录](../../../../cloudfunctions/labApi/pets-catalog.json)为准。卡池云函数已部署，部署核验见[开发历史](../../../../doc/03-开发历史.md#29-卡池云函数部署2026-10-24)。
