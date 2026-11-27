# 原语单词

[English](README.md) | [简体中文](README.zh-CN.md)

本仓库提供客户端源码和可直接运行的本地内容包。无需配置后端即可体验学习卡片、任务目录与任务阅读。

## 页面预览

客户端沿用应用现有的页面结构与流程，底部有四个主入口：

- **学习**：单词复习、例句和发音。
- **游戏**：任务目录、搜索、正文阅读和角色语音。
- **数据**：学习统计和进度。
- **我的**：账户、收藏和个人设置。

![学习页面](docs/screenshots/local-study.jpg)

![任务目录](docs/screenshots/local-quests.jpg)

![任务阅读](docs/screenshots/local-reading.jpg)

## 本地运行

安装 Node.js 和 npm 后，在仓库根目录执行：

```sh
cd web
npm ci
npm run export
npm run preview
```

浏览器打开 `http://127.0.0.1:4173`。导出前会从仓库内的 `data/local-content-1.4.0.zip` 准备本地内容，并创建默认的 `web/.env.local`；不需要配置外部 API、内容源或本机绝对路径。

本地模式使用同源本地 API 和仓库内的数据。内容包包含 5 条 1.4.0 及以前的任务、9 条可跳转到原台词的学习词组、可搜索的游戏设定和角色台词，以及从 [ECDICT](https://github.com/skywind3000/ECDICT) 提取的演示词典。点击「开始学习」可直接进入。收藏、学习记录和设置保存在本地 API 进程内，重启预览服务后会重置。

本地模式不会请求生产后端或外部内容服务。abandon、ability 和 abstract 各有一段单词发音和一段例句录音。任务台词使用浏览器语音合成。

本地预览只模拟学习体验需要的数据接口；注册、密码、通知、反馈和版本更新等服务端功能不会伪装成成功。未实现的本地 API 会明确返回 501。

源码采用 [MIT 许可](LICENSE)，ECDICT 保留其 [MIT 许可声明](shared/word-form-index.LICENSE.txt)。游戏文本和录音适用各自的权利条款。
