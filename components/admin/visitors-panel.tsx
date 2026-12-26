"use client";

import { useCallback, useEffect, useState } from "react";
import type { VisitDailyPoint, VisitRecord, VisitStats } from "@/lib/types";
import "./visitors-panel.css";

const beijing = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function VisitTime({ utc, today }: { utc: string; today: string }) {
  const time = new Date(`${utc.replace(" ", "T")}Z`);
  if (Number.isNaN(time.getTime())) return <span>时间未知</span>;
  const full = beijing.format(time);
  const [date, clock] = full.split(" ");
  const label = date === today.replaceAll("-", "/") ? "今天" : date.startsWith(today.slice(0, 4)) ? date.slice(5) : date;
  return <time dateTime={time.toISOString()} title={full}>{label} <b>{clock}</b></time>;
}

function Source({ referrer }: { referrer: string }) {
  if (!referrer) return <span className="vis-muted">未提供来源</span>;
  const host = new URL(referrer).host;
  if (host.replace(/^www\./, "") === window.location.host.replace(/^www\./, "")) {
    return <span>站内跳转</span>;
  }
  return <span className="vis-external">{host}</span>;
}

function Device({ visit }: { visit: VisitRecord }) {
  const { device, platform, browser } = visit;
  const computer = device === "电脑";
  return (
    <span className="vis-device">
      {device !== "未知设备" && (
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.6" strokeLinecap="round" role="img" aria-label={device}>
          {computer ? (
            <><rect x="2" y="4" width="20" height="13" rx="2" /><path d="M12 17v3M8 20h8" /></>
          ) : (
            <><rect x={device === "手机" ? 6 : 4} y="2" width={device === "手机" ? 12 : 16} height="20" rx="2.5" /><path d="M11 19h2" /></>
          )}
        </svg>
      )}
      {[platform || device, browser].filter(Boolean).join(" · ")}
    </span>
  );
}

function VisitTrend({ daily }: { daily: VisitDailyPoint[] }) {
  const [selected, setSelected] = useState<string>();
  const current = daily.find((d) => d.date === selected) ?? daily[daily.length - 1];
  const max = Math.max(...daily.map((day) => day.visits), 1);
  return (
    <section className="vis-box glass-strong">
      <div className="vis-heading">
        <h3>近 14 天</h3>
        <span>每日访问次数</span>
      </div>
      <div className="vis-days">
        {daily.map((day, i) => (
          <button type="button" key={day.date} aria-pressed={current.date === day.date}
            aria-label={`${day.date}，${day.visits} 次访问，${day.visitors} 个 IP`}
            onClick={() => setSelected(day.date)} onFocus={() => setSelected(day.date)}
            onMouseEnter={() => setSelected(day.date)}>
            <span>{day.visits || ""}</span>
            <span className="vis-slot"><i style={{ height: `${day.visits / max * 100}%` }} /></span>
            <span>{i === daily.length - 1 ? "今" : day.date.slice(8)}</span>
          </button>
        ))}
      </div>
      <p className="vis-day-value">
        <b>{current.date.slice(5).replace("-", "/")}</b>
        {current.visits} 次访问 · {current.visitors} 个 IP · 作品页 {current.workVisits} 次
      </p>
    </section>
  );
}

function PopularPages({ pages }: { pages: VisitStats["topPages"] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <section className="vis-box glass-strong">
      <div className="vis-heading">
        <h3>热门页面 <small>全部记录</small></h3>
        {pages.length > 4 && (
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? "收起" : `展开前 ${pages.length} 名`}
          </button>
        )}
      </div>
      {pages.length === 0 && <p className="vis-empty">暂无访问记录</p>}
      <ol className="vis-ranking">
        {pages.slice(0, expanded ? pages.length : 4).map((page) => (
          <li key={page.path}>
            <span title={page.path}>{page.title}</span><b>{page.visits} 次</b>
            <i><span style={{ width: `${page.visits / pages[0].visits * 100}%` }} /></i>
          </li>
        ))}
      </ol>
    </section>
  );
}

function RecentVisits({ recent, today }: { recent: VisitRecord[]; today: string }) {
  const [filter, setFilter] = useState<"all" | "works" | number>("all");
  const numbered = typeof filter === "number";
  const shown = recent.filter((item) => filter === "all" ||
    (filter === "works" ? item.path !== "/" : item.network === filter));
  const networkCounts = new Map<number, number>();
  for (const { network } of recent) {
    if (network) networkCounts.set(network, (networkCounts.get(network) ?? 0) + 1);
  }
  return (
    <section className="vis-box glass-strong vis-recent">
      <div className="vis-heading">
        <h3>最近访问 <small>{filter === "all" ? `${recent.length} 条` : `${shown.length} / ${recent.length} 条`}</small></h3>
        <div className="vis-filter">
          {numbered ? (
            <button type="button" className="vis-clear" onClick={() => setFilter("all")}>IP {String(filter).padStart(2, "0")} · 清除筛选 ×</button>
          ) : (
            <>
              <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>全部</button>
              <button type="button" aria-pressed={filter === "works"} onClick={() => setFilter("works")}>只看作品</button>
            </>
          )}
        </div>
      </div>
      {recent.length > 0 && (
        <p className="vis-help">
          {numbered ? "已显示这批记录中来自同一 IP 的所有页面，可能有多人共用网络。" :
            "编号只在当前列表内有效。点击高亮的 IP 编号，可查看同一网络的其他记录。"}
        </p>
      )}
      {shown.length === 0 ? (
        <p className="vis-empty">{filter === "works" ? "最近的记录里没有作品页访问" : "暂无访问记录"}</p>
      ) : (
        <table>
          <thead>
            <tr><th>时间（北京）</th><th>访问页面</th><th>访问来源</th><th>设备与浏览器</th><th>IP 编号</th></tr>
          </thead>
          <tbody>
            {shown.map((visit) => {
              const count = visit.network && networkCounts.get(visit.network);
              const id = visit.network ? `IP ${String(visit.network).padStart(2, "0")}` : "未知";
              return (
                <tr key={visit.id}>
                  <td><VisitTime utc={visit.createdAt} today={today} /></td>
                  <td title={visit.path}>{visit.title}</td>
                  <td><Source referrer={visit.referrer} /></td>
                  <td><Device visit={visit} /></td>
                  <td>
                    {count && count > 1 && !numbered
                      ? <button type="button" className="vis-network" aria-label={`查看 ${id} 的 ${count} 条记录`}
                          onClick={() => setFilter(visit.network!)}>{id}<span>×{count}</span></button>
                      : <span className="vis-muted">{id}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

export default function VisitorsPanel() {
  const [stats, setStats] = useState<VisitStats | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const res = await fetch("/api/visits", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) setStats(null);
      if (!res.ok) throw new Error(String(res.status));
      setStats(await res.json() as VisitStats);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  if (!stats) {
    return loading ? <p role="status" className="text-sm text-text-muted">正在加载访客数据…</p> : (
      <div role="alert" className="glass-strong rounded-3xl p-6 text-sm">
        访客数据加载失败
        <button type="button" onClick={load} className="ml-4 text-accent">重试</button>
      </div>
    );
  }

  const cards = [
    { label: "今天", visits: stats.todayVisits, networks: stats.todayVisitors, works: stats.todayWorkVisits },
    { label: "近 7 天", visits: stats.weekVisits, networks: stats.weekVisitors, works: stats.weekWorkVisits },
    { label: "全部记录", visits: stats.totalVisits, networks: stats.uniqueVisitors, works: stats.totalWorkVisits },
  ];
  return (
    <div className="vis-dashboard">
      <div className="vis-heading">
        <h2>访问概览 <small>北京时间</small></h2>
        <button type="button" disabled={loading} onClick={load} className="vis-refresh glass-chip">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 5v6h-6M20 11a8 8 0 1 0-2 6.5" /></svg>
          {loading ? "刷新中" : "刷新"}
        </button>
      </div>
      {error && <p role="alert">刷新失败，仍显示上次加载的记录。</p>}
      <div className="vis-box glass-strong vis-totals">
        <dl>
          {cards.map(({ label, visits, networks, works }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd><strong>{visits.toLocaleString("zh-CN")}</strong> 次</dd>
              <dd><span>{networks} 个 IP</span><span>作品页 {works} 次</span></dd>
            </div>
          ))}
        </dl>
        <details>
          <summary>同一标签页内每页只记一次，多人可能共用一个 IP。<span>统计说明</span></summary>
          <ul>
            <li>每条记录代表一次页面访问。能正常保存会话时，同一标签页刷新或返回不重复计数，新开标签页可能再计一次。</li>
            <li>IP 是访问时的网络地址。每个时段分别去重，缺失的地址不计入 IP 数。多人共用网络或一人切换网络，都会让 IP 数与实际人数不同。</li>
            <li>已登录的管理员和能识别的自动程序会被跳过。未登录的本人、未识别的程序仍可能计入，拦截脚本也可能漏记。</li>
            <li>未提供来源可能来自书签、手动输入或隐藏来源的应用。设备信息由浏览器提供，旧记录的来源可能沿用最初打开的页面。</li>
            <li>近 7 天包括今天和前 6 天。全部记录{stats.firstDate ? `从 ${stats.firstDate} 起` : ""}，系统定期清理 400 天前的记录。最近访问只列出最新 30 条。</li>
          </ul>
        </details>
      </div>
      <div className="vis-insights">
        <VisitTrend daily={stats.daily} />
        <PopularPages pages={stats.topPages} />
      </div>
      <RecentVisits key={stats.recent[0]?.id} recent={stats.recent} today={stats.daily[stats.daily.length - 1].date} />
    </div>
  );
}
