# 作品集维护说明

日常开发和提交步骤见[贡献指南](../AGENTS.md)。环境变量、PDF 发布和后台清理操作见 [README](../README.md)。

## 数据与缓存

- `lib/db.ts` 在首次调用数据库方法时执行 `runMigrations()`。数据库结构统一维护在 `lib/schema.ts` 的 `BASE_SCHEMA_SQL`、`COLUMN_PATCHES` 和 `RECORDED_MIGRATIONS` 中。`npm run test:schema` 只检查引用关系，`npm run db:push` 会改写配置指向的数据库。
- `tags` 和 `software` 在库中用逗号分隔，通过 `tagsToArray()` 和 `tagsToString()` 转换。修改返回字段时同时核对 `lib/types.ts` 与 `lib/work-mappers.ts`。首页使用精简的 `HomeWork`，后台和详情页使用 `Work`。
- 首页和公开的 `GET /api/works` 共用 `lib/home-works.ts` 的 `getHomeWorks()`。缓存函数读取失败时让异常向外抛出，防止 `unstable_cache` 将临时故障缓存为空作品集。
- 首页和详情页的缓存周期为 300 秒。写入成功后用 `revalidatePath()` 刷新受影响的首页、详情页及站点地图，用 `revalidateTag()` 更新对应的 `works`、`work:<id>`、`intro` 或 `detail-sections` 标签。可参考 `app/api/works/route.ts`。

## 后台写入与并发

- `proxy.ts` 保护 `/admin`。遇到 503 时先检查 `ADMIN_SECRET_KEY`。管理员写接口依次调用 `requireSameOrigin(req)` 和 `requireAuth(req)`，任一步返回响应就立即返回。使用 `lib/api-response.ts` 的 `ok()` 和 `fail()` 统一响应格式。
- 更新、保存和排序作品时，传入上次读取的 `expectedUpdatedAt`。没有版本号时省略字段，空字符串会触发 400。版本冲突返回 409。
- 复用 `lib/db.ts` 的 `TOUCH_WORK_UPDATED_AT_SQL`，保留毫秒精度。新版本号要在同一事务内读回，避免把其他会话后续写入的时间戳返回给客户端。
- 登录、发送验证码和管理员密钥校验使用全局限流。访问统计同时限制单个 IP 和全站请求。统一用 `lib/client-ip.ts` 的 `getClientIp()` 处理代理头。限流计数默认存入 Turso，配置 Upstash 后改用 Redis。
- 动态口令在 `/admin/totp-setup` 绑定。邮箱验证码由 `lib/verification-codes.ts` 管理，5 分钟内最多尝试 5 次。`lib/email.ts` 优先使用配置的 `EMAIL_HOST`，并保留 QQ 邮件服务器的备用地址。

## 图片、视频与 PDF

1. 作品媒体统一使用 `lib/upload-client.ts` 的 `uploadImageToR2()`。先向 `/api/upload/presigned` 申请上传地址，再用 `PUT` 直传 Cloudflare R2，最后调用 `/api/upload/process`。处理接口为图片生成 WebP 缩略图，为视频校验大小并返回原文件地址。
2. `lib/upload-policy.ts` 限制图片为 50 MiB、视频为 500 MiB。使用唯一的 `originals/` 对象键并保留 `IMMUTABLE_CACHE_CONTROL`。PDF 走独立的 `app/api/documents/` 接口，单份上限为 50 MiB。暂存文件使用 `no-store`，发布后使用 `public, max-age=0, must-revalidate`。
3. 在行映射函数中调用 `lib/media-url.ts` 的 `normalizeMediaUrl()`，用 `mediaUrlToKey()` 解析对象键。兼顾历史域名和 `R2_PUBLIC_URL`。将 Sharp、数据库客户端、R2 SDK 和 Node.js 加密模块留在服务端，避免依赖本地磁盘持久化。
4. 删除图片前在事务内确认至少保留一张，删除最后一张时返回 409。删除作品或图片时通过 `enqueueR2DeleteInTransaction()` 将清理任务写入同一事务。弃用的上传文件用 `enqueueR2Delete()` 入队。
5. `lib/r2-delete-jobs.ts` 按完整对象键核对引用并重试失败任务。后台维护接口、部分写接口和 `/api/cron/r2-delete` 会处理队列。相关回归测试见 `e2e/upload-policy.spec.ts` 和 `e2e/r2-delete.spec.ts`。

## 首页交互与渲染

- `components/home-hooks.ts` 每 5 分钟及页面恢复可见时尝试刷新。常规刷新中，作品最短间隔为 30 秒，简介和栏目为 10 分钟。区分首次加载、空作品集、筛选无结果和请求失败。刷新失败时保留已有作品与栏目折叠状态。
- 修改极光和玻璃效果前阅读[移动端性能记录](../.trae/documents/mobile-performance-optimization.md)。首页和详情页灯箱用 `LazyMotion` 配合 `components/motion-features.ts` 的 `loadMotionFeatures` 按需加载支持拖动与布局动画的 `domMax`。
- `app/layout.tsx` 全局挂载 `components/cursor.tsx`。滚动停止约 140 毫秒后恢复自定义光标。输入框、可编辑子元素及缩放区域保留原生指针，隐藏光点时同步设置 `visibility: hidden`。回归测试见 `e2e/admin-input-cursor.spec.ts`。
- Tailwind 主题在 `app/globals.css` 的 `@theme inline` 中。正文使用系统字体。运行 `npm run fonts:display -- "新标题"` 更新标题字体子集和字表，用 `npm run fonts:display -- --check` 离线核对。

## 测试数据

Playwright 使用一个测试进程串行执行用例，后台操作共用 `e2e/admin-api.ts`。使用 `npm run test:smoke` 前先核对 `SMOKE_BASE_URL` 和目标数据库。配置管理员凭据后，本地冒烟测试会创建、更新并删除测试作品。远程测试默认跳过这些写入。不要提交 `.next/`、`test-results/` 或 `tmp-e2e-*.db*`。
