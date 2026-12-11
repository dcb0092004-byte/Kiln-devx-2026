import { ERROR_CODES } from "@kiln/shared";
import { describe, expect, it } from "vitest";

import { errorKeys, MESSAGES, translate } from "./i18n";

describe("i18n", () => {
  it("has the same keys in English and Chinese, none empty", () => {
    expect(Object.keys(MESSAGES.zh).sort()).toEqual(Object.keys(MESSAGES.en).sort());
    for (const lang of ["en", "zh"] as const) {
      for (const [key, text] of Object.entries(MESSAGES[lang])) expect(text, `${lang}:${key}`).not.toBe("");
    }
  });

  it("has a title, an explanation and a next step for every error code", () => {
    for (const code of ERROR_CODES) {
      const keys = errorKeys(code);
      for (const k of Object.values(keys)) expect(MESSAGES.en[k], k).toBeTruthy();
    }
  });

  it("fills variables", () => {
    expect(translate("en", "intent.err.max", { max: 100 })).toBe("The most you can borrow is 100 USDC.");
    expect(translate("zh", "intent.err.max", { max: 100 })).toBe("最多可借 100 USDC。");
  });
});
