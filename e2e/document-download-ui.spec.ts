import { expect, test } from "@playwright/test";
import { ADMIN_SECRET } from "./admin-api";

function createGate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

test("后台只有确认更新后才上传 PDF，发布失败保留文件供重试", async ({ page }) => {
  const pdf = Buffer.from("%PDF-1.7\n%%EOF\n");
  const uploadUrl = "https://local.local.r2.cloudflarestorage.com/staged-resume";
  const uploadId = "f9a275ba-e631-4163-8008-88a58a885c67";
  const requests: string[] = [];
  const uploadGate = createGate();
  const publishGate = createGate();
  let publishAttempts = 0;
  await page.route("**/api/documents", async (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({ json: { resume: null, portfolio: { size: 1024, updatedAt: "2025-02-15T12:00:00.000Z" } } });
    }
    const body = route.request().postDataJSON();
    requests.push(body.action);
    if (body.action === "prepare") {
      expect(body).toEqual({ action: "prepare", kind: "resume", size: pdf.length });
      return route.fulfill({ json: { uploadUrl, uploadId } });
    }
    expect(body).toEqual({ action: "publish", kind: "resume", uploadId });
    if (++publishAttempts === 1) {
      await publishGate.promise;
      return route.fulfill({ status: 503, json: { message: "暂时无法发布" } });
    }
    return route.fulfill({ json: { size: pdf.length, updatedAt: "2025-04-18T12:00:00.000Z" } });
  });
  await page.route(uploadUrl, async (route) => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "cache-control, content-type",
      "access-control-allow-methods": "PUT",
    };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    expect(route.request().method()).toBe("PUT");
    expect(await route.request().headerValue("content-type")).toBe("application/pdf");
    expect(await route.request().headerValue("cache-control")).toBe("no-store");
    expect(route.request().postDataBuffer()).toEqual(pdf);
    requests.push("upload");
    await uploadGate.promise;
    await route.fulfill({ status: 200, headers });
  });

  await page.goto(`/admin?key=${ADMIN_SECRET}`);
  await page.getByRole("tab", { name: "详细介绍" }).focus();
  await page.keyboard.press("ArrowRight");
  const documentsTab = page.getByRole("tab", { name: "下载资料" });
  await expect(documentsTab).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(documentsTab).toHaveAttribute("aria-selected", "true");

  const resume = page.getByRole("group", { name: "简历 PDF" });
  const portfolio = page.getByRole("group", { name: "作品集 PDF" });
  await expect(resume.getByText("随网站部署的 PDF")).toBeVisible();
  await expect(portfolio.getByText("后台已发布的 PDF")).toBeVisible();
  await expect(resume.getByRole("link", { name: "下载当前简历 PDF" })).toHaveAttribute("href", "/api/documents/resume");
  await expect(portfolio.getByRole("link", { name: "下载当前作品集 PDF" })).toHaveAttribute("href", "/api/documents/portfolio");
  await expect(portfolio.locator("time")).toHaveAttribute("datetime", "2025-02-15T12:00:00.000Z");
  await expect(portfolio.getByText("1.0 KB")).toBeVisible();

  const updateResume = resume.getByRole("button", { name: "更新简历 PDF" });
  await expect(updateResume).toBeDisabled();
  await resume.locator('input[type="file"]').evaluate((input) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["%PDF-1.7\n%%EOF\n"], "简历.PDF"));
    (input as HTMLInputElement).files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(resume.getByText("简历.PDF", { exact: true })).toBeVisible();
  await expect(updateResume).toBeEnabled();
  await expect(portfolio.getByRole("button", { name: "更新作品集 PDF" })).toBeDisabled();
  expect(requests).toEqual([]);

  try {
    await updateResume.click();
    await expect(resume.getByRole("status")).toContainText("正在上传");
    await expect(updateResume).toBeDisabled();
    await page.getByRole("tab", { name: "作品列表" }).click();
    await page.getByRole("link", { name: "TZH. 回前台" }).click();
    await expect(page.getByText("PDF 正在更新，请完成后再离开。")).toBeVisible();
    await documentsTab.click();
    uploadGate.resolve();
    await expect(resume.getByRole("status")).toContainText("正在发布");
    await page.getByRole("button", { name: "退出", exact: true }).click();
    await expect(page.getByRole("tab", { name: "下载资料" })).toHaveAttribute("aria-selected", "true");
    await expect(resume.getByText("随网站部署的 PDF")).toBeVisible();
  } finally {
    uploadGate.resolve();
    publishGate.resolve();
  }
  await expect(resume.getByRole("alert")).toContainText("暂时无法发布");
  await expect(resume.getByText("随网站部署的 PDF")).toBeVisible();
  await page.getByRole("tab", { name: "作品列表" }).click();
  await documentsTab.click();
  await expect(resume.getByText("简历.PDF", { exact: true })).toBeVisible();

  await updateResume.click();
  await expect(resume.getByRole("status")).toContainText("已发布");
  await expect(resume.getByText("后台已发布的 PDF")).toBeVisible();
  await expect(resume.locator("time")).toHaveAttribute("datetime", "2025-04-18T12:00:00.000Z");
  await expect(updateResume).toBeDisabled();
  expect(requests).toEqual(["prepare", "upload", "publish", "prepare", "upload", "publish"]);
  await page.getByRole("link", { name: "TZH. 回前台" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("窄屏可独立选择 PDF，文件格式错误时禁用更新", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.route("**/api/documents", (route) =>
    route.fulfill({ json: { resume: null, portfolio: null } })
  );
  await page.goto(`/admin?key=${ADMIN_SECRET}`);
  await page.getByRole("tab", { name: "下载资料" }).click();
  await expect(page).toHaveURL(/\?tab=documents$/);
  await page.reload();
  const portfolio = page.getByRole("group", { name: "作品集 PDF" });
  await expect(portfolio).toBeVisible();
  const input = portfolio.locator('input[type="file"]');
  await expect(input).toHaveAccessibleName("选择作品集 PDF");
  await input.setInputFiles({ name: "not-a-pdf.txt", mimeType: "text/plain", buffer: Buffer.from("text") });
  await expect(portfolio.getByRole("alert")).toContainText("PDF");
  const updatePortfolio = portfolio.getByRole("button", { name: "更新作品集 PDF" });
  await expect(updatePortfolio).toBeDisabled();

  await input.evaluate((element) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new ArrayBuffer(52_428_801)], "too-large.pdf", { type: "application/pdf" }));
    (element as HTMLInputElement).files = transfer.files;
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(portfolio.getByRole("alert")).toContainText("50 MiB");
  await expect(updatePortfolio).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
