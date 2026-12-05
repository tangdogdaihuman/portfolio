import { expect, test } from "@playwright/test";

test("桌面导航只在边缘折射实时页面，减少动态效果后停用", async ({ page }) => {
  await page.goto("/");
  const navigation = page.getByRole("navigation", { name: "主导航" });
  await expect(navigation).toHaveCSS("backdrop-filter", /^url\(/);

  await page.addStyleTag({ content: `body::after {
    content: "";
    position: fixed;
    z-index: 69;
    inset: 0 0 auto;
    height: 110px;
    pointer-events: none;
    background: repeating-linear-gradient(45deg, #fafafa 0 5px, #101010 5px 10px);
  }` });

  const rendered = await navigation.screenshot({ animations: "disabled" });
  const unfiltered = await navigation.screenshot({
    animations: "disabled",
    style: "header > nav { backdrop-filter: none !important; }",
  });
  const difference = await page.evaluate(async ([withGlass, withoutGlass]) => {
    const pixels = async (encoded: string) => {
      const image = new Image();
      image.src = `data:image/png;base64,${encoded}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height);
    };
    const [glass, flat] = await Promise.all([pixels(withGlass), pixels(withoutGlass)]);
    const changed = (start: number, end: number) => {
      let count = 0;
      for (let y = start; y < end; y++) {
        for (let x = 110; x < glass.width - 110; x++) {
          const index = (y * glass.width + x) * 4;
          if (Math.abs(glass.data[index] - flat.data[index]) > 18) count++;
        }
      }
      return count;
    };
    const middle = Math.floor(glass.height / 2);
    return { edge: changed(3, 10), center: changed(middle - 3, middle + 4) };
  }, [rendered.toString("base64"), unfiltered.toString("base64")]);
  expect(difference.edge).toBeGreaterThan(80);
  expect(difference.center).toBeLessThan(difference.edge / 5);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(navigation).toHaveCSS("backdrop-filter", "none");
  await navigation.getByRole("link", { name: "联系", exact: true }).click();
  await expect(page.locator("#contact")).toBeFocused();
});

test.describe("触屏导航", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("使用无背景滤镜的菜单并支持焦点返回", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("navigation", { name: "主导航" })).toHaveCSS("backdrop-filter", "none");
    await page.getByRole("button", { name: "打开导航菜单" }).click();
    const menu = page.getByRole("navigation", { name: "移动导航" });
    await expect(menu.getByRole("link", { name: "联系", exact: true })).toBeVisible();
    await expect(menu).toHaveCSS("backdrop-filter", "none");
    await page.keyboard.press("Escape");
    await expect(menu).not.toBeVisible();
    await expect(page.getByRole("button", { name: "打开导航菜单" })).toBeFocused();
  });
});
