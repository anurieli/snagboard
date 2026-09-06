// @vitest-environment jsdom
// ============================================================================
// The components, actually rendered.
// ============================================================================
// jsdom has no MediaRecorder and no getDisplayMedia, which makes it a fair
// stand-in for the environments where this has to degrade rather than break:
// WebViews, embedded browsers, and anything served over plain HTTP. The
// recording buttons are expected to be absent here, not broken.
import "fake-indexeddb/auto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SnagWidget } from "../src/react/SnagWidget.js";
import { listQueued, flushOutbox } from "../src/react/outbox.js";
import type { Attachment, Snag, SnagAdapter, SnagSubmission, Viewer } from "../src/types.js";

const viewer: Viewer = { id: "u1", label: "Sam", isOwner: false };

function makeAdapter(overrides: Partial<SnagAdapter> = {}) {
  const submitted: SnagSubmission[] = [];
  const adapter: SnagAdapter = {
    viewer: async () => viewer,
    upload: async (_blob, contentType, kind) =>
      ({ ref: "r1", kind, contentType }) satisfies Attachment,
    submit: async (submission) => {
      submitted.push(submission);
      return { id: "s1", ...submission } as unknown as Snag;
    },
    list: async () => [],
    attachmentUrl: (ref) => `/blobs/${ref}`,
    ...overrides,
  };
  return { adapter, submitted };
}

beforeAll(() => {
  // jsdom implements neither, and the composer creates preview URLs for images.
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

beforeEach(async () => {
  window.localStorage.clear();
  // Start each test with an empty queue so one test's failure is not another's.
  for (const _ of await listQueued()) {
    await flushOutbox(makeAdapter().adapter);
  }
});

afterEach(cleanup);

async function openTab() {
  const tab = await screen.findByRole("button", { name: "Feedback" });
  fireEvent.pointerDown(tab, { clientY: 100 });
  fireEvent.pointerUp(tab, { clientY: 100 });
}

describe("SnagWidget", () => {
  it("renders nothing at all when there is no viewer", async () => {
    const { adapter } = makeAdapter({ viewer: async () => null });
    const { container } = render(<SnagWidget adapter={adapter} />);
    await waitFor(() => expect(container.querySelector(".sb")).toBeNull());
  });

  it("renders nothing when disabled, without even asking who the viewer is", async () => {
    const viewerFn = vi.fn(async () => viewer);
    const { adapter } = makeAdapter({ viewer: viewerFn });
    const { container } = render(<SnagWidget adapter={adapter} enabled={false} />);
    await new Promise((r) => setTimeout(r, 10));
    expect(container.querySelector(".sb")).toBeNull();
    expect(viewerFn).not.toHaveBeenCalled();
  });

  it("mode=tab: shows a tab, and a tap opens the composer", async () => {
    const { adapter } = makeAdapter();
    const { container } = render(<SnagWidget adapter={adapter} />);
    await openTab();
    expect(container.querySelector(".sb-panel.sb-open")).not.toBeNull();
    expect(container.querySelector(".sb-dock")).toBeNull();
  });

  it("mode=tab: a drag moves the tab instead of opening anything", async () => {
    const { adapter } = makeAdapter();
    const { container } = render(<SnagWidget adapter={adapter} />);
    const tab = await screen.findByRole("button", { name: "Feedback" });
    fireEvent.pointerDown(tab, { clientY: 100 });
    fireEvent.pointerMove(tab, { clientY: 260 });
    fireEvent.pointerUp(tab, { clientY: 260 });
    expect(container.querySelector(".sb-panel.sb-open")).toBeNull();
    expect(window.localStorage.getItem("snagboard.tab.top")).not.toBeNull();
  });

  it("mode=panel: docks a full-height panel rather than a floating card", async () => {
    const { adapter } = makeAdapter();
    const { container } = render(<SnagWidget adapter={adapter} mode="panel" />);
    await openTab();
    expect(container.querySelector(".sb-dock.sb-open")).not.toBeNull();
    expect(container.querySelector(".sb-panel")).toBeNull();
  });

  it("mode=inline: renders the composer with no tab and no launcher", async () => {
    const { adapter } = makeAdapter();
    const { container } = render(<SnagWidget adapter={adapter} mode="inline" />);
    await screen.findByPlaceholderText("What happened?");
    expect(container.querySelector(".sb-tab")).toBeNull();
    expect(container.querySelector(".sb-inline")).not.toBeNull();
  });

  it("a controlled `open` replaces the launcher entirely", async () => {
    const { adapter } = makeAdapter();
    const { container, rerender } = render(
      <SnagWidget adapter={adapter} mode="panel" open={false} />,
    );
    await waitFor(() => expect(container.querySelector(".sb-dock")).not.toBeNull());
    expect(container.querySelector(".sb-tab")).toBeNull();
    expect(container.querySelector(".sb-dock.sb-open")).toBeNull();

    rerender(<SnagWidget adapter={adapter} mode="panel" open={true} />);
    expect(container.querySelector(".sb-dock.sb-open")).not.toBeNull();
  });

  it("every mode renders the same composer", async () => {
    for (const mode of ["tab", "panel", "inline"] as const) {
      const { adapter } = makeAdapter();
      const view = render(<SnagWidget adapter={adapter} mode={mode} />);
      if (mode !== "inline") await openTab();
      await screen.findByPlaceholderText("What happened?");
      for (const label of ["Bug", "Tweak", "Feature", "Note"]) {
        expect(screen.getByText(label)).toBeTruthy();
      }
      view.unmount();
    }
  });
});

describe("the composer", () => {
  async function type(text: string) {
    const box = await screen.findByPlaceholderText("What happened?");
    fireEvent.change(box, { target: { value: text } });
    return box;
  }

  it("sends the words, the type, and the page context", async () => {
    const { adapter, submitted } = makeAdapter();
    render(<SnagWidget adapter={adapter} mode="inline" surface="Settings" />);
    fireEvent.click(await screen.findByText("Tweak"));
    await type("the save button is too small");
    fireEvent.click(screen.getByText("Send"));

    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(submitted[0].type).toBe("tweak");
    expect(submitted[0].text).toBe("the save button is too small");
    expect(submitted[0].context.surface).toBe("Settings");
    expect(submitted[0].context.route).toBe(window.location.pathname);
  });

  it("carries the reporter asking for a person", async () => {
    const { adapter, submitted } = makeAdapter();
    render(<SnagWidget adapter={adapter} mode="inline" />);
    await type("this whole flow confused me");
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByText("Send"));
    await waitFor(() => expect(submitted[0]?.wantsHuman).toBe(true));
  });

  it("will not send an empty report", async () => {
    const { adapter, submitted } = makeAdapter();
    render(<SnagWidget adapter={adapter} mode="inline" />);
    const send = await screen.findByText("Send");
    expect((send as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(send);
    expect(submitted).toHaveLength(0);
  });

  it("remembers the type they picked last time", async () => {
    const { adapter } = makeAdapter();
    const first = render(<SnagWidget adapter={adapter} mode="inline" />);
    fireEvent.click(await screen.findByText("Feature"));
    first.unmount();

    const { adapter: second } = makeAdapter();
    const { container } = render(<SnagWidget adapter={second} mode="inline" />);
    await waitFor(() => {
      const on = container.querySelector(".sb-type-on");
      expect(on?.textContent).toBe("Feature");
    });
  });

  it("parks a failed send in the outbox instead of losing it", async () => {
    const { adapter } = makeAdapter({
      submit: async () => {
        throw new Error("offline");
      },
    });
    render(<SnagWidget adapter={adapter} mode="inline" />);
    await type("everything is broken and I cannot save");
    fireEvent.click(screen.getByText("Send"));

    await screen.findByText(/will send itself/i);
    const queued = await listQueued();
    expect(queued).toHaveLength(1);
    expect(queued[0].draft.text).toBe("everything is broken and I cannot save");
  });

  it("keeps every word on screen when there is no outbox to park it in", async () => {
    // The private-mode / IDB-disabled path. Losing the report is the one
    // outcome that is never acceptable.
    const original = globalThis.indexedDB;
    // @ts-expect-error deliberately removing it for this test
    delete globalThis.indexedDB;
    try {
      const { adapter } = makeAdapter({
        submit: async () => {
          throw new Error("offline");
        },
      });
      render(<SnagWidget adapter={adapter} mode="inline" />);
      const box = await type("a report I do not want to retype");
      fireEvent.click(screen.getByText("Send"));

      await screen.findByText(/did not send/i);
      expect((box as HTMLTextAreaElement).value).toBe("a report I do not want to retype");
    } finally {
      globalThis.indexedDB = original;
    }
  });

  it("hides the recording buttons where the browser cannot record", async () => {
    // jsdom has no MediaRecorder, which is exactly the degradation being tested.
    const { adapter } = makeAdapter();
    render(<SnagWidget adapter={adapter} mode="inline" />);
    await screen.findByPlaceholderText("What happened?");
    expect(screen.queryByLabelText("Record the screen")).toBeNull();
    expect(screen.queryByLabelText("Attach a voice note")).toBeNull();
  });

  it("hides the camera button unless the host supplied a way to capture", async () => {
    const { adapter } = makeAdapter();
    const view = render(<SnagWidget adapter={adapter} mode="inline" />);
    await screen.findByPlaceholderText("What happened?");
    expect(screen.queryByLabelText("Screenshot this page")).toBeNull();
    view.unmount();

    render(
      <SnagWidget adapter={adapter} mode="inline" capture={async () => new Blob(["x"])} />,
    );
    await screen.findByLabelText("Screenshot this page");
  });
});

// ============================================================================
// Putting it down and picking it back up.
// ============================================================================
// Between them these are the promise the chrome makes: a report you started is
// still there when you come back to it, it goes where you put it, and getting
// a screenshot into it is a drag rather than a trip through a file picker.
describe("the floating card", () => {
  async function open() {
    const tab = await screen.findByRole("button", { name: /^Feedback/ });
    fireEvent.pointerDown(tab, { clientY: 100 });
    fireEvent.pointerUp(tab, { clientY: 100 });
  }

  it("moves when dragged by its heading, and remembers where it was left", async () => {
    const { adapter } = makeAdapter();
    const { container } = render(<SnagWidget adapter={adapter} />);
    await open();

    const head = container.querySelector(".sb-panel-head")!;
    fireEvent.pointerDown(head, { clientX: 300, clientY: 200 });
    fireEvent.pointerMove(head, { clientX: 420, clientY: 260 });
    fireEvent.pointerUp(head, { clientX: 420, clientY: 260 });

    const saved = window.localStorage.getItem("snagboard.card.pos");
    expect(saved).not.toBeNull();
    expect(JSON.parse(saved!)).toMatchObject({ left: expect.any(Number), top: expect.any(Number) });
  });

  it("does not move when the heading press was on a button in it", async () => {
    const { adapter } = makeAdapter();
    const { container } = render(<SnagWidget adapter={adapter} />);
    await open();

    const minimise = await screen.findByLabelText("Minimise");
    fireEvent.pointerDown(minimise, { clientX: 300, clientY: 200 });
    fireEvent.pointerMove(container.querySelector(".sb-panel-head")!, {
      clientX: 420,
      clientY: 260,
    });
    fireEvent.pointerUp(container.querySelector(".sb-panel-head")!, { clientX: 420, clientY: 260 });

    expect(window.localStorage.getItem("snagboard.card.pos")).toBeNull();
  });

  it("a docked panel has no drag handle, because it has one correct position", async () => {
    const { adapter } = makeAdapter();
    const { container } = render(<SnagWidget adapter={adapter} mode="panel" />);
    await open();
    expect(container.querySelector(".sb-panel-head.sb-head-grab")).toBeNull();
  });

  it("keeps a half-written report when it is put away, and says so on the tab", async () => {
    const { adapter } = makeAdapter();
    const { container } = render(<SnagWidget adapter={adapter} />);
    await open();

    fireEvent.change(await screen.findByPlaceholderText("What happened?"), {
      target: { value: "half a thought" },
    });
    fireEvent.click(await screen.findByLabelText("Minimise"));

    expect(container.querySelector(".sb-panel.sb-open")).toBeNull();
    expect(container.querySelector(".sb-tab-dot")).not.toBeNull();

    await open();
    expect(container.querySelector(".sb-panel.sb-open")).not.toBeNull();
    expect((await screen.findByPlaceholderText("What happened?")) as HTMLTextAreaElement)
      .toHaveProperty("value", "half a thought");
  });

  it("marks nothing on the tab when there was nothing to keep", async () => {
    const { adapter } = makeAdapter();
    const { container } = render(<SnagWidget adapter={adapter} />);
    await open();
    fireEvent.click(await screen.findByLabelText("Minimise"));
    expect(container.querySelector(".sb-tab-dot")).toBeNull();
  });
});

describe("dropping images on the composer", () => {
  const drop = (el: Element, files: File[]) =>
    fireEvent.drop(el, { dataTransfer: { types: ["Files"], files } });

  it("attaches an image dropped anywhere on it", async () => {
    const { adapter } = makeAdapter();
    const { container } = render(<SnagWidget adapter={adapter} mode="inline" />);
    await screen.findByPlaceholderText("What happened?");

    drop(container.querySelector(".sb-composer")!, [
      new File(["png"], "shot.png", { type: "image/png" }),
    ]);

    expect(await screen.findByAltText("attachment")).not.toBeNull();
  });

  it("ignores what is not an image, rather than attaching junk", async () => {
    const { adapter } = makeAdapter();
    const { container } = render(<SnagWidget adapter={adapter} mode="inline" />);
    await screen.findByPlaceholderText("What happened?");

    drop(container.querySelector(".sb-composer")!, [
      new File(["notes"], "notes.txt", { type: "text/plain" }),
    ]);

    expect(screen.queryByAltText("attachment")).toBeNull();
  });

  it("shows where to drop, and stops showing it when the drag leaves", async () => {
    const { adapter } = makeAdapter();
    const { container } = render(<SnagWidget adapter={adapter} mode="inline" />);
    await screen.findByPlaceholderText("What happened?");
    const composer = container.querySelector(".sb-composer")!;

    fireEvent.dragEnter(composer, { dataTransfer: { types: ["Files"] } });
    expect(container.querySelector(".sb-drop")).not.toBeNull();

    fireEvent.dragLeave(composer, { dataTransfer: { types: ["Files"] } });
    expect(container.querySelector(".sb-drop")).toBeNull();
  });

  it("ignores a drag that carries text rather than files", async () => {
    const { adapter } = makeAdapter();
    const { container } = render(<SnagWidget adapter={adapter} mode="inline" />);
    await screen.findByPlaceholderText("What happened?");

    fireEvent.dragEnter(container.querySelector(".sb-composer")!, {
      dataTransfer: { types: ["text/plain"] },
    });
    expect(container.querySelector(".sb-drop")).toBeNull();
  });
});
