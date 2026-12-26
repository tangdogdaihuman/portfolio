import Link from "next/link";
import VersionBadge from "@/components/admin/version-badge";
import DeferredFontStylesheet from "@/components/deferred-font-stylesheet";

export const metadata = { title: "管理后台", robots: { index: false, follow: false } };

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="group/admin min-h-screen bg-surface">
      <DeferredFontStylesheet text="管理后台绑定动态口令" />
      <header className="flex items-center justify-between border-b border-border px-6 py-4 group-has-[[data-admin-console]]/admin:hidden">
        <span className="font-display text-xl text-text">管理后台</span>
        <Link
          href="/"
          className="text-sm text-text-muted hover:text-text transition-colors"
        >
          回前台
        </Link>
      </header>
      {children}
      <VersionBadge />
    </div>
  );
}
