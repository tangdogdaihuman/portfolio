export default function VersionBadge() {
  const sha = process.env.NEXT_PUBLIC_GIT_SHA || "dev";
  const builtAt = process.env.NEXT_PUBLIC_BUILD_TIME || "";
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 hidden select-none rounded-md bg-bg px-2 py-1 text-[0.68rem] tracking-wider text-text-muted lg:block">
      {builtAt} · {sha}
    </div>
  );
}
