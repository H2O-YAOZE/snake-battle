from docx import Document
from docx.shared import Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH

doc = Document()

# ── 样式 ──
style = doc.styles['Normal']
style.font.name = '等线'
style.font.size = Pt(12)
style.paragraph_format.space_after = Pt(8)
style.paragraph_format.line_spacing = 1.5

for level, size in [('Heading 1', 22), ('Heading 2', 16), ('Heading 3', 14)]:
    s = doc.styles[level]
    s.font.size = Pt(size)
    s.font.bold = True
    s.font.color.rgb = RGBColor(0, 51, 102)
    s.paragraph_format.space_before = Pt(20)
    s.paragraph_format.space_after = Pt(8)

# ── 封面 ──
doc.add_paragraph()
doc.add_paragraph()
title = doc.add_paragraph()
title.alignment = WD_ALIGN_PARAGRAPH.CENTER
run = title.add_run('贪吃蛇大作战')
run.font.size = Pt(32)
run.font.bold = True
run.font.color.rgb = RGBColor(0, 180, 220)

sub = doc.add_paragraph()
sub.alignment = WD_ALIGN_PARAGRAPH.CENTER
sub.add_run('扫个码，50 个人一起玩\n一个文科生用 AI 做的小游戏').font.size = Pt(14)

doc.add_page_break()

# ── 这是什么 ──
doc.add_heading('这是什么', level=1)
doc.add_paragraph(
    '贪吃蛇大作战是一个网页小游戏。打开浏览器、扫个码就能玩，不用下载任何东西。\n\n'
    '最多支持 50 个人同时在同一张地图上对战。你可以吃掉食物让自己变长，也可以把别人的蛇撞死。\n'
    '每局 2 分钟，结束自动排名，然后下一局自动开始。'
)

# ── 怎么玩 ──
doc.add_heading('怎么玩', level=1)

doc.add_heading('操控', level=2)
doc.add_paragraph('电脑上：方向键（↑↓←→）或 WASD 控制蛇的移动方向，按空格键可以短暂加速。')
doc.add_paragraph('手机上：屏幕下方有虚拟方向键，按住中间按钮加速。')

doc.add_heading('基本规则', level=2)
rules = [
    '控制蛇在地图上移动，吃掉红色食物，蛇身会变长一节',
    '撞到地图边界会死',
    '撞到自己身体会死',
    '撞到其他玩家的蛇也会死',
    '活到最后、吃最多食物的玩家分数最高',
]
for r in rules:
    doc.add_paragraph(f'• {r}')

doc.add_heading('道具（吃到了会有临时效果）', level=2)
items = [
    ('加速', '蛇移动变快，持续 12 秒'),
    ('护盾', '碰一次不死，护盾挡掉，持续 12 秒'),
    ('幽灵', '可以穿过其他蛇的身体，持续 10 秒'),
    ('磁铁', '附近的食物自动吸过来'),
    ('双倍', '吃食物分数翻倍，持续 15 秒'),
    ('缩小', '周围敌人的蛇身缩掉 3 节'),
]
for name, desc in items:
    doc.add_paragraph(f'• {name}：{desc}')

doc.add_heading('缩圈', level=2)
doc.add_paragraph(
    '游戏开始 50 秒后，安全区会慢慢缩小。留在圈外会死。\n'
    '活着的玩家必须往中间挤，越到后面越刺激。'
)

# ── 界面长什么样 ──
doc.add_heading('界面长什么样', level=1)

ui = [
    ('主画面', '整个屏幕是游戏地图，深色背景，你的蛇在最中间。镜头会跟着你的蛇头移动。'),
    ('左上角', '显示你当前的分数，以及加速还能用几秒。'),
    ('右上角', '排行榜，显示当前前 8 名玩家的昵称和分数。'),
    ('左下角', '一个小地图，能看到整张地图的全貌、其他玩家的大概位置。'),
    ('左侧中间', '击杀播报——谁被谁干掉了，会在这里滚动显示。'),
    ('底部提示', '电脑端显示"空格加速"，手机端显示虚拟摇杆。'),
    ('自己 vs 别人', '你的蛇头上有名字标签、颜色更亮；别人的蛇是不同颜色，撞不得。'),
]
for name, desc in ui:
    p = doc.add_paragraph()
    run = p.add_run(f'{name}：')
    run.font.bold = True
    p.add_run(desc)

# ── 50 人联网怎么做到的 ──
doc.add_heading('50 人同时在线，怎么做到的', level=1)

doc.add_paragraph(
    '这个游戏跑在一台云服务器上（放在阿里云乌兰察布机房）。\n\n'
    '所有人的操作——你按一下方向键、吃了一个食物、撞了别人的蛇——都会在一瞬间传到服务器，'
    '服务器算完结果，再同步给所有人。整个过程快到感觉不到延迟。'
)

doc.add_heading('底盘怎么搭的', level=2)
doc.add_paragraph(
    '游戏界面是一个网页文件，打开浏览器就能跑。\n'
    '服务器端用的是跟网页配合最好的后台语言（能同时处理几百个人的实时消息），'
    '专门选了适合做实时对战的技术方案——就像你做直播要用推流软件一样，'
    '做 50 人实时游戏也得用专门的通讯方式。\n\n'
    '这些技术选型的目的只有一个：50 个人挤在一起玩，谁都不卡。'
)

doc.add_heading('稳定性怎么保证', level=2)
doc.add_paragraph(
    '• 每局 2 分钟自动循环，结束后 8 秒自动开局，全程不用人工管\n'
    '• 第一个人加入自动当房主，也可以手动点"开始游戏"提前开局\n'
    '• 60 秒没人开局的话，自动开始——不会干等着\n'
    '• 玩家掉线会自动清理，不影响其他人\n'
    '• 服务器挂了重新启动就行，游戏数据不丢'
)

doc.add_heading('能扛多少人', level=2)
doc.add_paragraph(
    '设计目标是 50 人同时在线流畅对战。\n'
    '目前跑在一台基础配置的云服务器上，如果未来要支持更多人（比如展会几百人），'
    '只需要升级服务器配置——云服务器可以随时扩容。'
)

# ── 为什么要做这个 ──
doc.add_heading('为什么要做这个', level=1)
doc.add_paragraph(
    '这个游戏是一个"证明"。\n\n'
    '做它的人叫一氧化二氢，法学硕士，不会写代码。\n'
    '他用 AI 对话工具，像聊天一样把需求说给 AI，AI 帮他把代码写出来。\n'
    '整个过程不到 5 分钟。\n\n'
    '一个文科生，靠 AI，做出了一个 50 人在线的实时对战游戏。\n\n'
    '这意味着什么？\n'
    '意味着以后做软件，不需要人人都学编程。\n'
    '但不管谁用 AI，AI 背后都要跑算力。\n'
    '算力在哪？超聚变在卖。'
)

# ── 扫码即玩 ──
doc.add_heading('怎么加入', level=1)
doc.add_paragraph(
    '浏览器打开：http://8.130.149.236:3456\n\n'
    '输入昵称（最长 12 个字），点"加入游戏"，等着就行。\n'
    '一局结束会自动开下一局，随时可以加入。'
)

doc.add_paragraph()
p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
run = p.add_run('—— xFusion · 超聚变 ——')
run.font.size = Pt(10)
run.font.color.rgb = RGBColor(150, 150, 170)

# ── 保存 ──
output_path = 'D:/claude-workspace/snake-battle/docs/贪吃蛇大作战-游戏说明.docx'
doc.save(output_path)
print(f'Saved: {output_path}')
