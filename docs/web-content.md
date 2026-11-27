# Web 静态内容

## 运行配置

仓库内包含本地运行所需的内容包，存放在 `data/local-content-1.4.0.zip`，任务范围截至 `≤1.4.0`。运行 Web 导出时会自动解包到静态目录。真实部署仍可使用单独发布的静态内容包；通过 `EXPO_PUBLIC_CONTENT_REVISION` 指定内容版本，如果 Web 与内容文件不同源，再用 `EXPO_PUBLIC_CONTENT_BASE_URL` 指定内容站点 origin。真实账户、登录和用户学习状态需要兼容的 API 服务；本仓库不含后端。

缺少文件或版本不匹配时，页面会显示可操作的错误，不会回退为空数据。

运行方式见仓库根目录 `README.md`。本地内容读取失败或版本不匹配时，页面会显示可操作的错误，不会回退为空数据。

## 浏览器 SQLite 多标签兼容

Expo SQLite 16.0.10 默认的 OPFS `AccessHandlePoolVFS` 会独占文件访问句柄，同一来源下第二个 Web 窗口无法同时打开同一数据库。Web 使用的 `study-sync-v1.db` 和 `reading-progress-v1.db` 通过项目内的 `openAppDatabaseAsync` 切换到支持 Web Locks 的协作式 OPFS VFS；原生 App 仍直接使用 Expo SQLite 默认实现。首次切换时，在跨标签锁内检查旧库完整性，将表结构、记录、索引、触发器和 SQLite 版本元数据复制到新 VFS，并再次执行完整性校验。旧 VFS 文件保留作恢复副本，迁移未全部完成时不会写入完成标记，下次启动会从旧副本重新执行。

`npm run start` 和 `npm run export` 会对锁文件固定的 Expo SQLite 16.0.10 应用版本保护补丁，并集成 vendored 的 `OPFSCoopSyncVFS`。升级 `expo-sqlite` 时必须重新审查 worker、VFS 和数据库迁移；不要绕过 `openAppDatabaseAsync`，也不要恢复 Web 页面直接打开默认 OPFS VFS。共享 VFS 会在其他窗口异常关闭后等待并重试释放中的句柄，避免遗留回滚日志导致数据库打开失败。

Expo SQLite 16.0.10 的 Web OPFS VFS 默认最多准备 6 个文件句柄。当前客户端会同时使用学习队列、阅读进度数据库及其 SQLite 辅助文件，旧版本留下的有效文件也必须保留；容量不足时 SQLite 会返回 `sqlite3_open_v2`，使学习页和阅读进度无法加载。导出前应用受版本保护的补丁，将最小容量扩为 16，并为已有文件池补足句柄。补丁只增加空闲 OPFS 文件槽，不清理或覆盖已存在的 SQLite 文件和用户记录。

## 浏览器本地搜索

全局搜索把任务、设定和角色/战斗语音全文搜索交给同一个浏览器 Worker。全局搜索只发送一次 Worker 消息，并返回三组分页结果。任务搜索按结果页读取静态双语正文，用于生成命中片段和对话跳转 ID。搜索词不会发送到服务端。首次准备索引或读取未缓存的任务正文需要下载内容；资源读取失败会显示错误并支持重试。空查询的任务、版本及游戏设定目录直接使用静态目录。

搜索索引、Worker、清单及任务正文必须随同一个内容版本发布。公开索引可被下载；`robots.txt` 只约束遵守规则的爬虫，不提供访问控制。

## 本地内容

本地包包含 5 条 1.4.0 及以前的任务、9 条有任务台词出处的学习词组、游戏设定、角色与战斗台词及相应搜索索引。词典从 ECDICT 原始 CSV 筛选生成。演示录音单独存放在 `web/public/local-study-audio/v1/`，为 3 个演示词各提供发音和例句录音。任务台词使用浏览器语音合成。

维护者可在 `web/` 运行 `npm run package:local-content -- <源内容 ZIP> <ECDICT CSV>` 重新生成内容包，需要 Python 3.9 或更新版本。源 ZIP 要包含带所选任务及索引的 `edge-search-data/`。生成器从源 ZIP 读取游戏资料，从 ECDICT CSV 读取词条、释义、音标和等级标签。包内不包含音频文件。
