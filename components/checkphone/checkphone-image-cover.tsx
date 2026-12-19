"use client";

import {
  useEffect,
  useState,
  type CSSProperties,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { ShownImage } from "@/components/ui/shown-image";
import type { CheckPhoneImageFields, CheckPhoneSnapshot } from "@/lib/checkphone-config";
import {
  CHECKPHONE_IMAGES_UPDATED_EVENT,
  enqueueCheckPhoneImages,
  enqueueCheckPhoneSelectedImage,
} from "@/lib/checkphone-image-generation";
import { readPhoneSnapshotCache } from "@/lib/checkphone-storage";

const REQUEST_CHECKPHONE_IMAGE_EVENT = "request-checkphone-image";
type ManualImageRequest = { image: CheckPhoneImageFields; accepted: boolean };

export function useCheckPhoneImageAutomation<Payload>(
  snapshot: CheckPhoneSnapshot<Payload> | null,
  setSnapshot: Dispatch<SetStateAction<CheckPhoneSnapshot<Payload> | null>>,
): void {
  useEffect(() => {
    if (!snapshot) return;
    enqueueCheckPhoneImages(snapshot as CheckPhoneSnapshot);
  }, [snapshot?.id, snapshot?.updatedAt]);

  useEffect(() => {
    if (!snapshot) return;
    const handleManual = (event: Event) => {
      const detail = (event as CustomEvent<ManualImageRequest>).detail;
      if (detail && !detail.accepted) detail.accepted = enqueueCheckPhoneSelectedImage(snapshot as CheckPhoneSnapshot, detail.image);
    };
    window.addEventListener(REQUEST_CHECKPHONE_IMAGE_EVENT, handleManual);
    return () => window.removeEventListener(REQUEST_CHECKPHONE_IMAGE_EVENT, handleManual);
  }, [snapshot]);

  useEffect(() => {
    if (!snapshot) return;
    const snapshotId = snapshot.id;
    const characterId = snapshot.characterId;
    const appId = snapshot.appId;
    const handleUpdate = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== snapshotId) return;
      setSnapshot(readPhoneSnapshotCache<Payload>(characterId, appId));
    };
    window.addEventListener(CHECKPHONE_IMAGES_UPDATED_EVENT, handleUpdate);
    return () => window.removeEventListener(CHECKPHONE_IMAGES_UPDATED_EVENT, handleUpdate);
  }, [snapshot?.id, snapshot?.characterId, snapshot?.appId, setSnapshot]);
}

export function CheckPhoneImageCover({
  image,
  alt,
  className,
  style,
  pendingLabel = "图片生成中…",
  children,
  overlay,
}: {
  image: CheckPhoneImageFields;
  alt: string;
  className?: string;
  style?: CSSProperties;
  pendingLabel?: string;
  children?: ReactNode;
  overlay?: ReactNode;
}) {
  const ready = Boolean(image.imageMediaRef);
  const [manualState, setManualState] = useState<"idle" | "queued" | "error">("idle");
  useEffect(() => setManualState("idle"), [image]);
  function requestImage() {
    if (manualState === "queued") return;
    const detail: ManualImageRequest = { image, accepted: false };
    window.dispatchEvent(new CustomEvent(REQUEST_CHECKPHONE_IMAGE_EVENT, { detail }));
    setManualState(detail.accepted ? "queued" : "error");
  }
  return (
    <div
      className={`${className || ""} cp-checkphone-image-cover${ready ? " cp-checkphone-image-cover--ready" : ""}`.trim()}
      style={style}
    >
      {ready ? (
        <ShownImage mediaRef={image.imageMediaRef} className="cp-checkphone-generated-image" alt={alt} loading="eager" />
      ) : children}
      {overlay}
      {!ready && image.imageGenerationStatus !== "pending" && image.imageGenerationStatus !== "generated" && (
        <span
          role="button"
          tabIndex={0}
          aria-label="单独生成这张图片（可能产生一次生图费用）"
          aria-disabled={manualState === "queued"}
          title="按需生成单张图片，可能产生生图费用"
          onClick={(event) => { event.preventDefault(); event.stopPropagation(); requestImage(); }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); requestImage(); }
          }}
          style={{ position: "absolute", right: 6, bottom: 6, zIndex: 5, padding: "5px 8px", borderRadius: 10, background: "rgba(25, 28, 34, .78)", color: "white", fontSize: 11, lineHeight: 1.3, cursor: "pointer", pointerEvents: "auto" }}
        >
          {manualState === "queued" ? "已排队" : manualState === "error" ? "检查生图设置 / 重试" : image.imageGenerationStatus === "failed" ? "重试生图" : "生成此图"}
        </span>
      )}
      {!ready && image.imageGenerationStatus === "pending" ? (
        <div className="cp-checkphone-image-status" role="status">
          <span aria-hidden="true" />
          {pendingLabel}
        </div>
      ) : null}
    </div>
  );
}
