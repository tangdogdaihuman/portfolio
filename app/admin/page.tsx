import AdminPageClient from "@/components/admin/admin-page-client";
import { redirect } from "next/navigation";
import { hasAdminSession } from "@/lib/auth";

export default async function AdminPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!await hasAdminSession()) redirect("/admin/login");
  const { tab, work, draft } = await searchParams;
  const id = tab === "edit" ? work : draft;
  return <AdminPageClient
    initialTab={typeof tab === "string" ? tab : undefined}
    initialId={typeof id === "string" ? id : undefined}
  />;
}
