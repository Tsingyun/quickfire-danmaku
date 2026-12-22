# 快速发射 · 直播弹幕一键发射

一个油猴脚本：在直播页右侧提供一个可收起的快速发射面板，点击词条就能立刻发送弹幕。

支持平台：斗鱼 / 虎牙 / B站直播 / YouTube / Mildom。

## 核心功能

- 右侧悬浮面板，默认只显示前 5 个常用词条，数量可在「修改」里自定义（1–15）
- 词条较多时自动出现「更多」，点击后在左侧弹出剩余词条的单列滚动页，点页面空白自动收起
- 点击词条自动填入弹幕框并立即发送
- 「修改」可增删词条、用 ↑ / ↓ 调整顺序，词条与设置保存在浏览器本地
- 长句不撑高按钮，单行显示、末尾省略，悬停可看全文
- 面板可拖动，收起后贴住屏幕右侧

## 安装

1. 先安装 [Tampermonkey](https://www.tampermonkey.net/) 等油猴扩展
2. 打开 [`quickfire.user.js`](https://raw.githubusercontent.com/Tsingyun/quickfire-danmaku/main/quickfire.user.js)，按提示安装

## 开源许可

[GPL-2.0](LICENSE)
