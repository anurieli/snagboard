// @vitest-environment jsdom
// ============================================================================
// The stylesheet, resolved through a real cascade.
// ============================================================================
// The component tests assert that the right CLASSES are on the right elements,
// which is necessary and not sufficient: `sb-open` was present and correct on
// the docked panel while the panel sat 24px off the edge of the screen, because
// `.sb-right .sb-dock` (two classes) outranked a bare `.sb-open` (one) and won
// the closed transform. It looked open in the DOM and was cut off on screen.
//
// So these tests read the shipped stylesheet and ask jsdom for the COMPUTED
// value, which is the only way a specificity regression shows up in CI rather
// than in someone's browser.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(path.join(process.cwd(), "src/react/styles.css"), "utf8");

/** Render the given markup with the real stylesheet, and read a computed value. */
function computed(markup: string, selector: string, property: string): string {
  document.head.innerHTML = `<style>${css}</style>`;
  document.body.innerHTML = markup;
  const element = document.querySelector(selector);
  if (!element) throw new Error(`nothing matched ${selector}`);
  return window.getComputedStyle(element).getPropertyValue(property);
}

const dock = (side: "left" | "right", open: boolean) =>
  `<div class="sb sb-root sb-${side} sb-mode-panel">
     <div class="sb-dock ${open ? "sb-open" : ""}" id="target"></div>
   </div>`;

const card = (side: "left" | "right", open: boolean) =>
  `<div class="sb sb-root sb-${side} sb-mode-tab">
     <div class="sb-panel ${open ? "sb-open" : ""}" id="target"></div>
   </div>`;

describe("the open state wins the cascade", () => {
  for (const side of ["left", "right"] as const) {
    it(`docked panel on the ${side} sits flush when open`, () => {
      expect(computed(dock(side, true), "#target", "transform")).toBe("translateX(0)");
      expect(computed(dock(side, true), "#target", "opacity")).toBe("1");
      expect(computed(dock(side, true), "#target", "pointer-events")).toBe("auto");
    });

    it(`docked panel on the ${side} is offset and inert when closed`, () => {
      const offset = computed(dock(side, false), "#target", "transform");
      expect(offset).not.toBe("translateX(0)");
      expect(computed(dock(side, false), "#target", "opacity")).toBe("0");
      expect(computed(dock(side, false), "#target", "pointer-events")).toBe("none");
    });

    it(`floating card on the ${side} sits flush when open`, () => {
      expect(computed(card(side, true), "#target", "transform")).toBe("translateX(0)");
      expect(computed(card(side, true), "#target", "opacity")).toBe("1");
    });

    it(`floating card on the ${side} is offset and inert when closed`, () => {
      expect(computed(card(side, false), "#target", "transform")).not.toBe("translateX(0)");
      expect(computed(card(side, false), "#target", "opacity")).toBe("0");
    });
  }
});

// ============================================================================
// Theming. The docs used to say "set the variables on :root or any ancestor",
// which is false, and it was false in a way nobody would debug quickly: the
// override is inherited, the default is declared on the element, and a
// declaration on the element always wins. Found by theming the landing page.
// ============================================================================
describe("the documented theming override actually overrides", () => {
  /** Read a custom property off `.sb` with the host's stylesheet layered on. */
  function themed(hostCss: string): string {
    document.head.innerHTML = `<style>${css}</style><style>${hostCss}</style>`;
    document.body.innerHTML = `<div class="sb sb-root" id="target"></div>`;
    return window.getComputedStyle(document.querySelector("#target")!).getPropertyValue("--sb-bg");
  }

  it("takes the value when set on .sb, which is what the docs now say", () => {
    expect(themed(":root .sb { --sb-bg: #123456; }").trim()).toBe("#123456");
  });

  it("outranks the defaults whichever stylesheet the bundler emits first", () => {
    document.head.innerHTML = `<style>:root .sb { --sb-bg: #123456; }</style><style>${css}</style>`;
    document.body.innerHTML = `<div class="sb sb-root" id="target"></div>`;
    const value = window
      .getComputedStyle(document.querySelector("#target")!)
      .getPropertyValue("--sb-bg");
    expect(value.trim()).toBe("#123456");
  });
});
