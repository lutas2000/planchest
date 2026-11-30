import { useState, useEffect, useRef } from "react";
import type { CSSProperties } from "react";
import type { Entry, Viewport } from "../../src/viewer/index";
import { asset } from "./paths";
import { ScaledBox } from "./shared/controls";

const GAP = 24;

/**
 * Renders one frame per viewport (several when comparing), or one frame that
 * fills the canvas. A page with a state machine talks to the Viewer with
 * postMessage; see src/machine.ts.
 */
export function Preview({
  entry,
  anchor,
  viewports,
  fill,
  zoom,
  onFrames,
  onFrameLoad,
}: {
  entry: Entry;
  anchor?: string;
  viewports: Viewport[];
  fill: boolean;
  zoom: string;
  onFrames: (frames: (HTMLIFrameElement | null)[]) => void;
  /** Every load of a frame, including a reload or a link followed inside it. */
  onFrameLoad: (frame: HTMLIFrameElement) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const frames = useRef<(HTMLIFrameElement | null)[]>([]);
  const [fit, setFit] = useState(1);
  const [loaded, setLoaded] = useState<Record<number, boolean>>({});
  const [fragment, setFragment] = useState<{ html: string } | { error: string }>();
  const source = asset(entry.file);
  const count = fill ? 1 : viewports.length;
  const totalWidth =
    viewports.reduce((sum, v) => sum + v.width, 0) +
    GAP * (viewports.length - 1);
  const maxHeight = Math.max(...viewports.map((v) => v.height));
  useEffect(() => {
    setLoaded({});
  }, [entry.file]);
  useEffect(() => {
    if (!entry.fragmentStyles) return;
    const controller = new AbortController();
    const url = new URL(source, location.href);
    fetch(url, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw Error("Preview unavailable");
        const head = document.createElement("head");
        const base = document.createElement("base");
        base.href = url.href;
        head.append(base);
        for (const href of entry.fragmentStyles!) {
          const link = document.createElement("link");
          link.rel = "stylesheet";
          link.setAttribute("href", href);
          head.append(link);
        }
        const body = await response.text();
        setFragment({ html: '<!doctype html><meta charset="utf-8">' + head.innerHTML + body });
      })
      .catch((error) => {
        if (error.name !== "AbortError") setFragment({ error: error.message });
      });
    return () => controller.abort();
  }, [entry.fragmentStyles, source]);
  useEffect(() => {
    frames.current.length = count;
    onFrames(frames.current);
  });
  useEffect(() => {
    const observer = new ResizeObserver(([e]) =>
      setFit(
        Math.max(
          0.05,
          Math.min(
            1,
            (e.contentRect.width - 32) / totalWidth,
            (e.contentRect.height - 32) / maxHeight,
          ),
        ),
      ),
    );
    if (box.current) observer.observe(box.current);
    return () => observer.disconnect();
  }, [totalWidth, maxHeight]);
  const scale = zoom === "fit" ? fit : Number(zoom);
  const frame = (index: number, style: CSSProperties) => (
    <div className="frame" style={style}>
      {!loaded[index] && (
        <span className="loading">
          {fragment && "error" in fragment ? fragment.error : "Loading preview…"}
        </span>
      )}
      {(!entry.fragmentStyles || (fragment && "html" in fragment)) && <iframe
        key={entry.file}
        ref={(el) => {
          frames.current[index] = el;
        }}
        title={entry.title}
        src={entry.fragmentStyles ? undefined : source + (anchor ? "#" + encodeURIComponent(anchor) : "")}
        srcDoc={fragment && "html" in fragment ? fragment.html : undefined}
        sandbox="allow-scripts allow-forms"
        onLoad={(e) => {
          setLoaded((l) => ({ ...l, [index]: true }));
          onFrameLoad(e.currentTarget);
        }}
      />}
    </div>
  );
  if (fill)
    return (
      <div className="stage fill" ref={box}>
        {frame(0, { width: "100%", height: "100%" })}
      </div>
    );
  return (
    <div className="stage" ref={box}>
      <div className="frames" style={{ gap: GAP * scale }}>
        {viewports.map((v, index) => (
          <ScaledBox
            key={v.id}
            className="frame-space"
            width={v.width}
            height={v.height}
            scale={scale}
            overlay={
              viewports.length > 1 && (
                <span className="tag">
                  <b>{v.label}</b>
                  {v.width} × {v.height}
                </span>
              )
            }
          >
            {frame(index, { width: "100%", height: "100%" })}
          </ScaledBox>
        ))}
      </div>
    </div>
  );
}
