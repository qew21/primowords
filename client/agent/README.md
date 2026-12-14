# 剧情 Agent

提示词、关键词整理、搜索与工具调用顺序、对白排序、剧透范围和引用校验都在本目录。修改这些行为只需要开源仓库。

从 `story-agent.ts` 的 `runStoryTurn` 进入。模型请求和重试在 `story-model.ts`，规划和提示词在 `story-plan.ts` 与 `story-prompts.ts`，本地检索、补查、证据登记分别在 `story-search.ts`、`story-research.ts` 和 `story-evidence.ts`，输出与引用校验在 `story-output.ts`。Web 由 `useStoryConversation` 管理会话和分页，`useStoryRequest` 负责发送、重试和保存。

在开源仓库根目录运行下列命令。

```sh
npm --prefix web ci
npm --prefix web run test:agent
npm --prefix web run test:agent-eval
npm --prefix web run eval:agent
```

[质量回归说明](../../scripts/agent-eval/README.md) 收录 70 个固定中英文用例。默认在本机用随包数据和模拟回复检查检索、证据、语言、记忆与辅导边界，无需密钥。仅显式指定 `--live`、题号和次数上限时才调用 Radeon。可保存一批模型回复供后续离线复核，真实回答仍须人工对照原文。

`test:agent` 的单元测试使用虚构任务和预设模型响应，覆盖追问、工具回传、剧透范围、候选分页与分散保留、检索失败和引用校验。运行时不需要游戏内容包、API Key 或私有仓库。修改提示词时可以用这里的测试检查发送给模型的消息和工具结果。模型对提示词的实际响应仍需使用真实服务验证。

对话历史与剧情证据分开传递：最近四个成功轮次的旧回答各最多 2000 字符，仅用于承接、改写和翻译，不能作为剧情事实依据。任务出处包含实际命中的元数据字段（`taskField`），包括场景/角色摘要和第六步之后的步骤；展开与追问会重新读取对应字段，长文本围绕命中词保留证据窗口。缺引用的 `answered` 剧情回答纠正一次，仍失败则保留错误；明确的 `insufficient` 与纯语言回答允许无引用。分页数量与总数矛盾、同词页内/跨页重复 ID 都会报错，不会伪装成无资料。回归覆盖正常短末页、真实零命中和以上错误路径。

规划与最终回答使用 JSON。补查单独调用原生工具，最终请求以结构化证据携带补查结果。宽泛历史问题至少补查一次，初检中排名最高的对白在同一段内向后保留最多八行，覆盖命中之后交代的人物关系。应用逐条验证正文的 `[dN]` 标记并生成编号卡片，Web 可在「剧情出处」查看完整列表或点击正文编号核对单条原文。Web 用本地目录优先读取点名任务及范围内的直接相邻任务。

开放式选读会召回已确认的剧情兴趣。与任务名完全匹配的兴趣直接读取任务简介，缺少选读线索时由应用询问角色、地区或主题。英语练习从适用偏好或本轮要求读取方向，校验待译原句后生成题目。Radeon DeepSeek-V4.1-Flash 的 Web 验收覆盖刷新后推荐与英语练习、删除后重问、天空之琴任务的前后关系、旧蒙德历史补查和出处跳转。

「处理过程」中的 Token 行可同时显示本轮估算。按提供方和模型匹配随代码维护的官方价格，DeepSeek 直连显示人民币峰谷价区间，Radeon Token Factory 显示配额 pts。本机缓存或合并请求不重复计入。 [DeepSeek 模型定价](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/) · [Radeon 用量单价](https://amd-aim.github.io/radeon-cloud-docs/zh-cn/models/overview/#用量单价)

Web 使用 Enter 发送，Shift+Enter 换行。提交后清空输入框，等待期间逐步展示检索和工具结果。英文提问默认使用英文进度、回答和原文引用，用户可明确指定回复语言。最终正文在出处校验后展示。

### 双语真实模型回归

2026-12-11 用 Radeon DeepSeek-V4.1-Flash 在 Web 预览中核对以下十题。每题使用新对话，在原文可用时核对正文和引用。修正后复跑十题，部分相同请求复用了本机缓存。

| 语言 | 问题 | 核对结果 |
| --- | --- | --- |
| 中文 | 《烹饪的诀窍》先做什么，材料放在哪里？ | 野菇鸡肉串，蘑菇和肉在桶里，引用任务 467。 |
| 中文 | 眼前的斯坦利是谁，为什么沿用这个名字？ | 确认为真正斯坦利的探险同伴，说明借名动机，标出随包对白的本名缺口。 |
| 中文 | 《西风骑士团》调查几座庙宇，会议和后续怎么解释？ | 会议定为三座，区分任务 358 的表述与任务 306 补充的风魔龙身份及庙宇关系。 |
| 中文 | 《逃亡》里迪卢克约什么时候再见，这句英文怎么用？ | 引用任务 376 的真实英文对白和中文使用场景。 |
| 中文 | 目前剧情能否确认派蒙就是天理的维系者？ | 明确当前证据不足以确认该身份。 |
| 英文 | In “Wind-Riding Knight,” how does Amber introduce herself and why does she offer an escort? | 引用任务 354 的侦察骑士身份及巨龙出没的理由。 |
| 英文 | In “State of the Holy Lyre der Himmel,” how is some power restored and what is still needed? | 引用任务 379 的净化结晶及继续收集泪滴的安排。 |
| 英文 | In “Knight of the Realm,” how does Hertha’s offer affect future work and rewards? | 说明委托、居民信任和报酬的关系，指出对白未列出委托细项。 |
| 英文 | How do I use “give me a hand”? Give me an example and a short practice question. | 给出用法、例句和可作答的英文练习。 |
| 英文 | What did “Windblume” originally mean? Was there one real flower? | 引用任务 41413 的反抗暗语及没有唯一实物对应的对白。 |

## 图片分享

Web 问答与读后练习完成后，点击 AI 回答右上角时间旁的分享图标即可预览图片。默认包含本轮输入，可关闭「显示我的问题」或「显示我的回答」。关闭后请检查 AI 正文是否引用了个人内容。预览按原有回答生成，保留出处序号和任务标题，长回答可逐页下载 PNG。不生成分享链接、二维码或音频，也无需再次调用模型。

可导出的字段见 `story-share.ts`，分页规则见 `story-share-layout.ts`。打开预览时才绘制当前页，下载直接使用这张画布。图片宽度固定为 1440 像素，高度随内容调整，缩放浏览器窗口不改变换行。

长按 AI 回答中的英文词也可分享单句，海报标明「AI 摘句」或「AI excerpt」。它和有出处的原句海报共用书页、星光与风车插画。只有可回到原文的句子带二维码，有原声时才显示喇叭。

配色和版心见 `client/lib/poster-theme.ts`，插画源文件为 `client/lib/poster-art.web.ts`。修改插画后，在仓库根目录运行 `node scripts/generate-poster-art.mjs`，同步更新 `client/assets/poster-*.png`。仅重绘素材时需 Node 22.13+、可被 Node 找到的 `playwright-core` 和 Chromium，可通过 `CHROMIUM_EXECUTABLE_PATH` 指定浏览器。日常构建直接使用随包图片。

## 浏览器联调

在开源仓库根目录运行下列命令。

```sh
npm --prefix web run export
npm --prefix web run preview
```

打开 [本地预览](http://127.0.0.1:4173)，点击「开始学习」。任务步骤下方直接列出六道双语练习。关闭 AI 时点题目可以查看参考答案和原文依据。英文对白不超过 10 行的任务跳过练习。题包随本地内容导出，按任务 ID 读取。

「我的 → AI」默认关闭。启用时选择服务预设，或填写支持浏览器直连、工具调用和 JSON 输出的 OpenAI 兼容服务地址、模型和 API Key。默认地址为 `https://api.deepseek.com/v1`。配置使用 AES-GCM 加密保存在当前浏览器的 IndexedDB。启用后可从任务目录进入 AI，或点单道练习进入英语辅导。关闭保留本机配置，更换服务地址须重新输入密钥。

点 AI 设置标题旁的问号，可查看获取密钥的步骤。登录 [DeepSeek 开放平台](https://platform.deepseek.com/api_keys) 创建并复制密钥，回到设置选择「DeepSeek」预设，粘贴密钥后保存。密钥不上传到原语单词的线上服务器。需要请求模型时，浏览器直接将密钥和本轮所需内容发给 DeepSeek。[DeepSeek 按使用量计费](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)。

在 `npm run preview` 的本机地址使用 AMD 时，选择「AMD Radeon」并保存。该预设使用 `https://developer.amd.com.cn/radeon/api/v1` 和 `DeepSeek-V4.1-Flash`。旧配置如果沿用了 DeepSeek 直连的模型名，同一地址只需选择预设并保存，无需重新输入 Key。Radeon 不接受浏览器的跨域预检，只有本机模式下绑定回环地址的预览进程负责同源转发，目标固定为 AMD。密钥和本次必要内容仅在发送时经过本机进程，进程不记录密钥和消息，不使用环境中的测试密钥。静态托管或局域网预览需选择允许浏览器直连的服务。

历史每页 30 条对话，每条先读最近 20 轮。工具和请求详情按账号单独保留 7 天，最多 100 轮且不超过 5 MiB，单轮超过容量时不保存该轮详情。可在「我的 → AI → 对话处理详情」查看用量、单独清除。正文、出处、Token、估算费用和已确认的偏好仍可用。模型回复缓存有独立的清理入口。

读后练习与普通聊天共用同一界面和本机历史。点击题目会续接同题对话，发送后才调用模型。可用中文、英文或中英混合回答，也可以先要提示、尝试改写、继续追问。长按任一 AI 回答中的英文词可以查词。辅导只使用该题和相关英文对白、近两轮同题对话及最多两条已确认的英语偏好，跳过全局剧情检索。使用「再练一次」可保留之前的作答并重新练习，「＋新对话」可切回普通对话。

搜索使用预览包里的 Worker、任务正文和词条，数据范围截至 1.4.0。提问示例：「《烹饪的诀窍》这个任务讲了什么？」可在「处理过程」中查看本轮工具调用和模型上下文。直连服务需要允许当前网页来源的跨域请求。

`runStoryTurn` 由宿主提供任务版本、按 ID 读取任务正文、词条别名、关键词候选分页和模型请求。候选页只含任务 ID、版本、标题命中和可靠的命中总数；开源核心负责分页、合并、按信息量分散保留、任务展开、段落排序及出处校验。宿主搜索适配器只查询本地索引，不预先截断候选或决定 Agent 相关性。调用方负责功能开关、凭证、会话持久化和界面。Android 调试包通过宿主适配器使用本地 SQLite 与 DeepSeek；浏览器预览使用本地 Worker 和预览内容。

闭源主仓库提供真实内容手动回归：`npm run test:story-agent:manual` 使用本地生成 SQLite 和确定性模型桩复现旧策略漏掉温迪传说任务的过程；配置临时 `DEEPSEEK_API_KEY` 后运行 `npm run test:story-agent:live` 可调用 DeepSeek 并打印真实工具、上下文、回答及引用。脚本不输出或保存 Key。它还会在开源 Agent 测试中检查相同的候选分页和工具循环。
