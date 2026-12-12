import { act, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Modal } from "./modal";

// jsdom has no showModal/close: stand in for them.
HTMLDialogElement.prototype.showModal = function () {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close = function () {
  this.removeAttribute("open");
};

describe("Modal", () => {
  it("closes its dialog when it unmounts or is hidden, so the next page stays usable", () => {
    const view = render(
      <Modal open onClose={() => {}} title="Check">
        body
      </Modal>,
    );
    const dialog = document.querySelector("dialog")!;
    expect(dialog.open).toBe(true);
    // A hidden <Activity> runs the effects' cleanups, as an unmount does.
    const before = dialog;
    act(() => view.unmount());
    expect(before.open).toBe(false);
  });
});
