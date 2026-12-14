# 原语单词

[English](README.md) | [简体中文](README.zh-CN.md)

本仓库提供客户端源码和可直接运行的本地内容包。无需配置后端即可体验学习卡片、任务目录与任务阅读。

剧情 Agent 的提示词、检索策略和工具调用可以在开源仓库独立修改、回归测试。参见 [剧情 Agent 开发说明](client/agent/README.md)。安装 Web 依赖后运行 `npm --prefix web run eval:agent` 可离线检查 70 个中英文场景，录制回放和按需实测见[质量回归说明](scripts/agent-eval/README.md)。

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

[阅读题库](client/agent/reading-questions/README.md)仅覆盖随包的 1.4.0 及以前任务。385 个任务共收录 2,310 道双语题，另有 61 个任务因英文对白不超过 10 行而跳过。后续版本的题目和批次清单不放入本仓库。

本地模式使用同源本地 API 和仓库内的数据。内容包包含全部 `≤1.4.0` 原神任务（当前为 446 个）、9 条可跳转到原台词的学习词组、可搜索的游戏设定和角色台词，以及从 [ECDICT](https://github.com/skywind3000/ECDICT) 提取的演示词典。点击「开始学习」可直接进入。演示收藏、学习记录和学习偏好保存在本地 API 进程内，重启预览服务后会重置。

「我的 → AI」可选开启剧情问答和读后练习辅导。配置经加密后和对话历史分别保存在当前浏览器，重启预览后仍可使用。选择「AMD Radeon」预设会填入 `DeepSeek-V4.1-Flash`。由于 AMD 拒绝浏览器的跨域预检，仅在回环地址运行的本机预览会将本次密钥和请求转发到固定的 AMD 接口，进程不保存密钥和消息。其他兼容服务由浏览器直连。

默认本地模式使用随包资源。abandon、ability 和 abstract 各有单词发音、ECDICT 词频排名和可跳转原文的任务例句。任务台词默认使用浏览器语音合成。配置可选的 `EXPO_PUBLIC_GAME_VOICE_API_URL` 后，可通过兼容的媒体服务播放英、日、中、韩原声。

本地预览只模拟学习体验需要的数据接口；注册、密码、通知、反馈和版本更新等服务端功能不会伪装成成功。未实现的本地 API 会明确返回 501。

本项目原创源码和文档采用 [MIT 许可](LICENSE)。ECDICT 派生数据遵循单独的 [MIT 许可声明](shared/word-form-index.LICENSE.txt)，也可在 [ECDICT 项目](https://github.com/skywind3000/ECDICT)中查看。

### 第三方数据与商标

原语单词是独立的学习项目，与米哈游（miHoYo / HoYoverse）没有隶属、合作、赞助或官方认可关系。演示数据包包含《原神》任务文本、游戏设定、角色与战斗台词及其派生搜索索引。《原神》及其名称、角色、游戏文本和商标等归米哈游 / HoYoverse 或相应权利人所有。收录这些内容不表示本项目拥有其权利，也不代表获准复用或再分发；本项目的 MIT 许可不覆盖第三方游戏内容。

内容包不含《原神》角色配音。另有 3 个 MP3 文件，分别是 3 个演示单词的发音；这些录音仍适用各自的权利条款，不包含在本项目源码许可中。
