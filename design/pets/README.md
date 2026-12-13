# 宠物像素素材

素材库现有十六种形象，每种五组动作、每组八帧，共 640 帧。本目录保存最初三只及 2026-10-21 三只的原图；2026-10-22 的十只原图保存在[独立素材包](collections/20261022/README.md)。十六只均已登记到[宠物目录](../../cloudfunctions/labApi/pets-catalog.json)，按新手、神入、精灵三池抽取，名称和概率以该目录为准；目录版本 2 已于 2026-10-24 部署到云端并通过实际调用核验。

素材通过内置 `imagegen` 生成，原图保留真实 RGBA 透明通道。青眠兽采用原生透明生成图；柠团龙、兜肚龙经工具背景提取。确认概念图、逐帧原图及[制作时的提示词配置](source-prompts-20261021.json)一并保存，具体生成方式见配置中的 `alphaSource`；提示词保留当时的讨论称呼，不覆盖当前目录名称。

[打开十六只安装版动画总览](previews/index.html)或[十只原制作版预览](collections/20261022/previews/index.html)。可直接用浏览器打开本地文件，查看棋盘格透明底、暂停动画、检查第 1～8 帧并切换 64／128 像素显示。[卡池页面预览](card-pools-preview-20261023.png)来自实际微信编译模板和组件宿主适配。

| 形象 | 设计特征 | 原图 | 动画预览 |
| --- | --- | --- | --- |
| 云朵猫 | 奶白毛色、蓝紫轮廓、额头星星 | [原图](cloudcat-master.png) | [待机](previews/cloudcat/idle.gif) |
| 暖暖狐 | 暖橙毛色、绿色围巾 | [原图](emberfox-master.png) | [待机](previews/emberfox/idle.gif) |
| 叶叶鸮 | 小叶子耳饰、圆润猫头鹰 | [原图](leafowl-master.png) | [待机](previews/leafowl/idle.gif) |
| 青眠兽（tealbuddy） | 尖耳、奶白面部与腹部、搞怪表情 | [概念](tealbuddy-concept.png) · [原图](tealbuddy-master.png) | [待机](previews/tealbuddy/idle.gif) |
| 柠团龙（yellowbuddy） | 大眼睛、歪头、圆胖柠黄色身体 | [概念](yellowbuddy-concept.png) · [原图](yellowbuddy-master.png) | [待机](previews/yellowbuddy/idle.gif) |
| 兜肚龙（bellybuddy） | 小头大肚、奶白腹部、深灰手套 | [概念](bellybuddy-concept.png) · [原图](bellybuddy-master.png) | [待机](previews/bellybuddy/idle.gif) |

每张原图按 8 列 × 5 行排列。行顺序固定为 `idle`、`happy`、`eat`、`sleep`、`walk`，每行八帧构成闭合循环；无文字、格线和背景。原图部分动作跨越等分网格，因此脚本识别完整角色的透明通道连通区域后按行列排序，不使用等分网格裁切。

生成提示词要点：用于微信小程序的低分辨率像素宠物动画表；同一角色、固定视角、颜色与轮廓保持一致，角色完整落在各格内；八列、五行动作按上述顺序排列，首尾自然衔接，避免镜头运动、比例漂移、写实纹理和背景装饰。分别指定表中各角色特征。背景提取提示词要点：仅去除格子外背景、阴影和残留色边，保留所有角色像素、动作、位置、布局与配件，输出实际透明通道。这些要点用于后续复用，不保证图像模型每次生成相同像素。

安装目录中的全部运行素材（项目根目录，需要 Python、Pillow 和 Node.js；Node 用于读取真实小程序组件的播放配置）：

```powershell
python -X utf8 scripts/install-pet-assets.py
```

[安装脚本](../../scripts/install-pet-assets.py)按目录选取原图，复用[统一裁切脚本](../../scripts/assemble-pet-sprites.py)重组五条 512 × 64 帧条及一张 64 × 64 封面，输出到目录指定的 `miniprogram/images/pets/<species>/`。安装版使用 256 色带透明调色板的索引色 PNG，导出时校验透明阈值下的完整轮廓不变，并检查本地包体积。原图与制作版 RGBA 保留，便于后续编辑。

裁切以完整角色边界及相邻角色边界限制外扩，避免窄间隔带入邻帧像素；同一物种统一缩放，每帧水平中心为 32，每组动作共用落地基线并保留上下运动。最近邻缩放为 64 × 64 帧，四边至少留 2 像素安全空间。制作版可用 `assemble-pet-sprites.py --source-dir <原图目录> --output-dir <制作输出目录>` 单独导出；默认制作输出为 `design/pets/runtime`，正式安装使用上面的安装命令。

`previews/` 的 GIF 放大至 128 × 128，仅供审阅，不进入小程序包。GIF 使用明确的一位透明索引，避免把 RGBA 中近乎透明的 RGB 杂色变成实色。预览时长从[实际组件](../../miniprogram/components/pet-sprite/index.js)及目录中的形象覆盖配置读取，GIF 与浏览器预览使用同一时长；各组的 `sprite-manifest.json` 是制作规格与时长的输出记录，不作为手工维护配置。

自动回归执行 `python -X utf8 tests/test_pet_sprite_packing.py`，覆盖跨网格裁切、行列窄间隔、索引色透明轮廓、GIF 透明转换、组件播放时长、当前名称优先级、全部 640 帧的居中、安全边界与实际帧变化，并比较 GIF 每个播放阶段与 PNG 的透明区域。实际验证结果见[卡池接入记录](../../doc/03-开发历史.md#28-十六只宠物与三卡池本地接入2026-10-23)。

客户端由[统一组件](../../miniprogram/components/pet-sprite/index.js)裁剪播放帧条。新增形象时准备同规格原图，登记形象及卡池 `entries` 权重，提升目录版本并重新安装；改名保留素材 ID，避免影响既有收藏和碎片。新增动作时同步动作元数据和组件时长。皮肤、服装需另行实现外观解析，不直接覆盖基础形象。
