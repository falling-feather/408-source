# 宠物像素素材

三种形象为云朵猫、暖暖狐、叶叶鸮。素材通过内置 `imagegen` 生成，再通过同一工具做背景提取，保留真实 RGBA 透明通道。运行时元数据以[云端宠物目录](../../cloudfunctions/labApi/pets-catalog.json)为准。

| 形象 | 设计特征 | 原图 | 动画预览 |
| --- | --- | --- | --- |
| 云朵猫 | 奶白毛色、蓝紫轮廓、额头星星 | [原图](cloudcat-master.png) | [待机](previews/cloudcat/idle.gif) |
| 暖暖狐 | 暖橙毛色、绿色围巾 | [原图](emberfox-master.png) | [待机](previews/emberfox/idle.gif) |
| 叶叶鸮 | 小叶子耳饰、圆润猫头鹰 | [原图](leafowl-master.png) | [待机](previews/leafowl/idle.gif) |

每张原图按 8 列 × 5 行排列。行顺序固定为 `idle`、`happy`、`eat`、`sleep`、`walk`，每行八帧构成闭合循环；无文字、格线和背景。原图部分动作跨越等分网格，因此脚本识别完整角色的透明通道连通区域后按行列排序，不使用等分网格裁切。

生成提示词要点：用于微信小程序的低分辨率像素宠物动画表；同一角色、固定视角、颜色与轮廓保持一致，角色完整落在各格内；八列、五行动作按上述顺序排列，首尾自然衔接，避免镜头运动、比例漂移、写实纹理和背景装饰。分别指定表中各角色特征。背景提取提示词要点：仅去除格子外背景、阴影和残留色边，保留所有角色像素、动作、位置、布局与配件，输出实际透明通道。这些要点用于后续复用，不保证图像模型每次生成相同像素。

重组命令（项目根目录，Python 需 Pillow）：

```powershell
python -X utf8 scripts/assemble-pet-sprites.py
```

脚本提取每个完整角色的边界及留白，对同一物种使用统一缩放，每帧水平中心固定为 32，每组动作使用同一落地基线，保留上下动作。以最近邻缩放组装为 64 × 64 帧，并检查四边至少保留 2 像素安全空间，避免相邻帧像素串入或角色裁切。输出到 `miniprogram/images/pets/<species>/`：五条 512 × 64 PNG 和一张封面 PNG。`previews/` 的 GIF 仅供审阅，不进入小程序包；`sprite-manifest.json` 记录组装规格。自动回归执行 `python -X utf8 tests/test_pet_sprite_packing.py`，覆盖跨网格样例和全部 120 帧。

客户端由[统一组件](../../miniprogram/components/pet-sprite/index.js)裁剪播放帧条。新增形象时准备同规格素材并登记到目录；新增动作时同步动作元数据和组件时长。皮肤、服装需另行实现外观解析，不直接覆盖基础形象。
