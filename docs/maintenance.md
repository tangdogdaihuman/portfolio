# 作品集维护说明

日常开发和提交步骤见[贡献指南](../AGENTS.md)。环境变量、PDF 发布和后台清理操作见 [README](../README.md)。

## 数据与缓存

- `lib/db.ts` 在首次调用数据库方法时执行 `runMigrations()`。数据库结构统一维护在 `lib/schema.ts` 的 `BASE_SCHEMA_SQL`、`COLUMN_PATCHES` 和 `RECORDED_MIGRATIONS` 中。`npm run test:schema` 只检查引用关系，`npm run db:push` 会改写配置指向的数据库。
- `tags` 和 `software` 在库中用逗号分隔，通过 `tagsToArray()` 和 `tagsToString()` 转换。修改返回字段时同时核对 `lib/types.ts` 与 `lib/work-mappers.ts`。首页使用精简的 `HomeWork`，后台和详情页使用 `Work`。
- 首页和公开的 `GET /api/works` 共用 `lib/home-works.ts` 的 `getHomeWorks()`。缓存函数读取失败时让异常向外抛出，防止 `unstable_cache` 将临时故障缓存为空作品集。
- 首页和详情页的缓存周期为 300 秒。写入成功后用 `revalidatePath()` 刷新受影响的首页、详情页及站点地图，用 `revalidateTag()` 更新对应的 `works`、`work:<id>`、`intro` 或 `detail-sections` 标签。可参考 `app/api/works/route.ts`。

## 后台写入与并发

- `proxy.ts` 先检查后台登录，管理页和动态口令设置页再校验会话。遇到 503 时先检查 `ADMIN_SECRET_KEY`。登录回跳只保留已知选项卡及编辑所需的作品或草稿编号。请用登录表单或动态口令，旧式带密钥的书签可能被浏览器历史和上游访问日志保留。
- 管理员写接口依次调用 `requireSameOrigin(req)` 和 `requireAuth(req)`。使用 `lib/api-response.ts` 的 `ok()` 和 `fail()` 返回禁止缓存的 JSON。登录、访问上报及上传说明按实际字节数限制在 16 KiB，其余 `readJsonBody` 请求默认 5 MiB。捕获的服务异常通过 `reportApiError({ scope, error })` 记录，避免把原文或请求正文放进监控元数据。
- 更新、保存和排序作品时传入上次读取的 `expectedUpdatedAt`，删除时用 `X-Expected-Updated-At` 请求头。个人介绍保存时核对读取到的版本，详情栏目删除时核对原始标题和正文。冲突返回 409，保留新版本并提示刷新。
- 复用 `lib/db.ts` 的 `TOUCH_WORK_UPDATED_AT_SQL`，保留毫秒精度。新版本号要在同一事务内读回，避免把其他会话后续写入的时间戳返回给客户端。
- 登录、发送验证码和管理员密钥校验使用全局限流。访问统计同时限制单个 IP 和全站请求。统一用 `lib/client-ip.ts` 的 `getClientIp()` 处理代理头。限流计数默认存入 Turso，配置 Upstash 后改用 Redis。
- 动态口令在 `/admin/totp-setup` 绑定。邮箱验证码在发送成功后只保存带密钥的校验值，5 分钟内最多尝试 5 次，同一验证码只能成功使用一次。发信失败不覆盖上一次有效记录。`lib/email.ts` 优先使用配置的 `EMAIL_HOST`，默认使用 QQ 邮件服务器，保留备用地址并校验证书。

## 访客统计

- 只记录首页和已发布的作品页。浏览器首次显示页面时上报，同一标签页内每个路径通常只计一次。可用会话存储时，刷新和返回沿用原标记。上报失败后再次进入可重试，支持随机访问编号的浏览器会复用本次编号，由数据库主键防止重复入库。
- 访问次数按记录行数统计。IP 数按各时段单独去重，排除空值和旧版的未知地址标记。列表仅显示最近 30 条，IP 编号按本次列表生成，刷新可能变化。共享网络、换网、未登录的站主、未识别的程序和脚本拦截都会影响对真人数量的估计。
- 今天、近 7 天和 14 天趋势均按北京时间的自然日计算，包含当天。热门页面汇总当前保留的全部记录，维护任务定期清理 400 天前的访问。
- 首次进入只取来源站点，站内切换页面记为站内跳转。缺少来源时显示「未提供来源」。旧数据保留原值，无法追溯真实点击路径。接口不返回原始浏览器标识、IP 或其摘要。

## 作品编辑、草稿和发布

- 从后台「作品列表」选择「编辑」「继续编辑」或「预览」。新建作品只需标题、简介和一项公开画廊素材。封面用于作品卡和分享，首图用于详情，主演示决定播放按钮。照片与视频共用素材区，星号只切换封面。
- 制作笔记可选制作过程、技术实验、AI 工作流或自由图文。默认只在后台保存，逐条勾选「随作品发布」后才会进入访客预览。仅同角度、相同裁切的两张图适合勾选对比滑块。空章节和未填全名称、数值的参数行不会公开。
- 「仅配图或海报」要被公开笔记或视频引用才会发布。「仅草稿」不会发布。公开笔记用到仅草稿图片时，先替换图片或调整范围。复用另一件作品的原图不会复制对象，也不会改变原作品的可见范围。曾经公开的外部地址和已经下载的文件不会因修改本稿而失效。
- 表单暂停输入约 750 毫秒后自动保存。出现「草稿已保存到服务器」后，可用同一管理员身份重新登录续写。正在上传的文件、失败的上传和未保存的输入没有跨设备保证。断网后保留页面并重试，登录过期时在新标签页登录。遇到版本冲突可另存为新草稿，或放弃本页改动并加载服务器版本。
- 「发布作品」「发布更新」先保存最新修改，再校验并一次性提交。未勾选的内容仍在作者端。「放弃草稿」会同时移除该稿的私有章节与素材引用，已有公开版本保持不变。删除整件作品前须先处理未发布修改与私有内容。

### 存储与兼容

1. 结构版本 `0011_private_work_drafts_and_presentation` 在 `works` 上追加默认值为 `{}` 的 `presentation`，记录公开的副标题、职责、笔记及素材展示信息。旧作品无需重写。保留 `works` 和 `work_images` 作为唯一公开数据源，`/work/[id]` 对原地址保持兼容。
2. `work_drafts` 按作品编号保存一份私有编辑稿，新稿的 `base_updated_at` 为空。私有接口 `/api/work-drafts` 和 `/api/work-drafts/[id]` 要求管理员登录，读取禁止缓存。写请求校验来源、草稿版本和公开版本。排序或置顶仅在原版本匹配时同步基准时间。
3. 发布走 `POST /api/works` 或 `PUT /api/works/[id]/save`，提交 `draftId`、`revision` 和已有作品的 `expectedUpdatedAt`。同一已发布版本允许重试。标题、正文、封面、图片和笔记在同一事务写入，成功后刷新首页、详情、站点地图和作品缓存。草稿保存不刷新公开缓存。
4. 画廊排序和笔记使用稳定的素材编号。旧客户端整组保存按原件和缩略图匹配已有编号，尝试移除仍在使用的素材会收到 409。PP-19 三条旧地址只在首页归为一组，映射和旧作品首图位于 `lib/portfolio-browse.ts`。筛选、顺序和返回位置只保留在访客本次浏览会话里。

## 图片、视频与 PDF

1. 工作台调用 `uploadImageToR2(file, true)`。先经 `/api/upload/presigned` 申请上传地址，再用 `PUT` 直传 Cloudflare R2，最后由 `/api/upload/process` 生成图片的 WebP 缩略图或校验视频大小。新素材使用 [R2 客户提供密钥的服务端加密](https://developers.cloudflare.com/r2/examples/ssec/)，原件与缩略图均受保护。每次上传的加密材料保存在私有表 `work_draft_media`。保护此表，切勿向前台、日志或错误信息输出上传凭据。
2. `lib/upload-policy.ts` 限制图片为 50 MiB、视频为 500 MiB。原件直传，上传说明的大小限制与原件无关。工作台上传使用 `private, no-store`，经 `/api/work-media/...` 校验当前公开引用或管理员身份后读取。支持视频分段请求和只取元数据的 `HEAD` 请求。公开响应每次重新验证，管理员预览禁止缓存。PDF 仍走独立的 `app/api/documents/` 接口，单份上限为 50 MiB。
3. 在行映射函数中调用 `lib/media-url.ts` 的 `normalizeMediaUrl()`，用 `mediaUrlToKey()` 解析对象键。兼顾历史域名和 `R2_PUBLIC_URL`。将 Sharp、数据库客户端、R2 SDK 和 Node.js 加密模块留在服务端，避免依赖本地磁盘持久化。
4. 删除图片前在事务内确认至少保留一张，删除最后一张时返回 409。删除作品或图片时通过 `enqueueR2DeleteInTransaction()` 将清理任务写入同一事务。弃用的上传文件用 `enqueueR2Delete()` 入队。
5. `lib/r2-delete-jobs.ts` 按完整对象键核对公开作品、画廊和私有草稿中的原件及缩略图。分配上传地址时同时安排一天后的遗留文件检查，有引用的对象会跳过。后台维护接口、部分写接口和 `/api/cron/r2-delete` 会处理队列。回归测试见 `e2e/work-drafts.spec.ts`、`e2e/work-media.spec.ts` 和 `e2e/work-editor.spec.ts`。

### 在接入真实存储前核对

隔离测试使用 SQLite 和模拟对象存储。实际环境要单独核对 [R2 跨域规则](https://developers.cloudflare.com/r2/buckets/cors/)，允许管理站点来源使用 `PUT`，请求头包括 `Content-Type`、`Cache-Control`、`x-amz-server-side-encryption-customer-algorithm`、`x-amz-server-side-encryption-customer-key` 和 `x-amz-server-side-encryption-customer-key-md5`。核对签名、缩略图处理、未登录读取限制、视频拖动及撤回。确认反向代理不会缓存后台响应，并评估媒体转发的带宽与超时。生产库变更、存储配置和上线均需另行授权。

## 首页交互与渲染

- `components/home-hooks.ts` 在页面可见时每 5 分钟及恢复可见时尝试刷新。常规刷新中，作品最短间隔为 30 秒，简介和栏目为 10 分钟。请求超时为 12 秒，局部失败时其余数据仍可更新，保留已有作品与栏目折叠状态。
- 后台按当前选项卡加载数据和表单。直接打开访客页只读取访问统计，独立的每小时维护任务仍按原计划触发。触屏或偏好减少动态效果时使用原生滚动。主题切换动画被中断时仍保留选择。
- 修改极光和玻璃效果前阅读[移动端性能记录](../.trae/documents/mobile-performance-optimization.md)。首页和详情页灯箱用 `LazyMotion` 配合 `components/motion-features.ts` 的 `loadMotionFeatures` 按需加载支持拖动与布局动画的 `domMax`。
- `app/layout.tsx` 全局挂载 `components/cursor.tsx`。滚动停止约 140 毫秒后恢复自定义光标。输入框、可编辑子元素及缩放区域保留原生指针，隐藏光点时同步设置 `visibility: hidden`。回归测试见 `e2e/admin-input-cursor.spec.ts`。
- Tailwind 主题在 `app/globals.css` 的 `@theme inline` 中。正文使用系统字体。运行 `npm run fonts:display -- "新标题"` 更新标题字体子集和字表，用 `npm run fonts:display -- --check` 离线核对。

## 测试数据

Playwright 使用一个测试进程串行执行用例，后台操作共用 `e2e/admin-api.ts`。使用 `npm run test:smoke` 前先核对 `SMOKE_BASE_URL` 和目标数据库。配置管理员凭据后，本地冒烟测试会创建、更新并删除测试作品。其他目标的凭据和写入范围见 [README](../README.md)。不要提交 `.next/`、`test-results/` 或 `tmp-e2e-*.db*`。
